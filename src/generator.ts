import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import type { NestBlocksConfig } from './config.js';
import { isReservedRpcName } from './decorators.js';

interface FoundMethod {
    name: string;
    method: string;
    controller: ts.ClassDeclaration;
    source: ts.SourceFile;
    contextPositions: number[];
    clientPositions: { index: number; name: string; optional: boolean }[];
    parameterCount: number;
    requiredArguments: number;
    line: number;
}

function decoratorName(checker: ts.TypeChecker, decorator: ts.Decorator): string | undefined {
    const expression = decorator.expression;
    const callee = ts.isCallExpression(expression) ? expression.expression : expression;
    const symbolLocation = ts.isIdentifier(callee)
        ? callee
        : ts.isPropertyAccessExpression(callee)
          ? callee.name
          : undefined;
    if (!symbolLocation) return undefined;
    const symbol = checker.getSymbolAtLocation(symbolLocation);
    const importSpecifier = symbol?.declarations?.find(ts.isImportSpecifier);
    if (importSpecifier) return (importSpecifier.propertyName ?? importSpecifier.name).text;
    if (symbol && (symbol.flags & ts.SymbolFlags.Alias) !== 0) {
        const target = checker.getAliasedSymbol(symbol);
        const declaration = target.declarations?.find(
            (candidate): candidate is ts.NamedDeclaration => 'name' in candidate && candidate.name !== undefined,
        );
        if (declaration?.name && ts.isIdentifier(declaration.name)) return declaration.name.text;
        return target.name;
    }
    return symbol?.name ?? symbolLocation.text;
}

function rpcName(checker: ts.TypeChecker, method: ts.MethodDeclaration, cwd: string): string | undefined {
    const decorators = method.modifiers?.filter(ts.isDecorator) ?? [];
    const rpcDecorators = decorators.filter((decorator) => decoratorName(checker, decorator) === 'RpcMethod');
    if (rpcDecorators.length === 0) return undefined;
    const decorator = rpcDecorators[0];
    if (rpcDecorators.length > 1) {
        const source = method.getSourceFile();
        const location = `${relative(cwd, source.fileName)}:${source.getLineAndCharacterOfPosition(method.getStart()).line + 1}`;
        throw new Error(`Method ${method.name.getText()} has more than one @RpcMethod decorator at ${location}.`);
    }
    if (!decorator) return undefined;
    const expression = decorator.expression;
    const location = `${relative(cwd, method.getSourceFile().fileName)}:${method.getSourceFile().getLineAndCharacterOfPosition(method.getStart()).line + 1}`;
    if (!ts.isCallExpression(expression)) {
        throw new Error(`Invalid @RpcMethod decorator on ${method.name.getText()} at ${location}; use @RpcMethod().`);
    }
    if (expression.arguments.length === 0) return method.name.getText().replace(/^['"]|['"]$/g, '');
    const arg = expression.arguments[0];
    if (!arg) return method.name.getText().replace(/^['"]|['"]$/g, '');
    if (ts.isStringLiteralLike(arg)) return arg.text;
    if (ts.isObjectLiteralExpression(arg)) {
        if (arg.properties.some(ts.isSpreadAssignment)) {
            throw new Error(
                `RPC method options cannot use spreads: ${method.name.getText()} at ${location}. Use a literal name.`,
            );
        }
        const name = arg.properties.find((property) => {
            if (!('name' in property) || !property.name) return false;
            if (
                (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name)) &&
                property.name.text === 'name'
            ) {
                return true;
            }
            return (
                ts.isComputedPropertyName(property.name) &&
                ts.isStringLiteralLike(property.name.expression) &&
                property.name.expression.text === 'name'
            );
        });
        if (name && ts.isPropertyAssignment(name) && ts.isStringLiteralLike(name.initializer))
            return name.initializer.text;
        if (name) {
            throw new Error(
                `RPC method name must be a string literal: ${method.name.getText()} at ${location}. Dynamic names cannot be generated safely.`,
            );
        }
        return method.name.getText().replace(/^['"]|['"]$/g, '');
    }
    throw new Error(
        `RPC method name must be statically known: ${method.name.getText()} at ${location}. Use a string literal name.`,
    );
}

function resolveClass(checker: ts.TypeChecker, expression: ts.Expression): ts.ClassDeclaration | undefined {
    if (ts.isPropertyAccessExpression(expression)) return resolveClass(checker, expression.expression);
    let symbol = checker.getSymbolAtLocation(expression);
    if (!symbol) return undefined;
    if ((symbol.flags & ts.SymbolFlags.Alias) !== 0) symbol = checker.getAliasedSymbol(symbol);
    return symbol.declarations?.find(ts.isClassDeclaration);
}

function unwrapExpression(expression: ts.Expression): ts.Expression {
    if (
        ts.isAsExpression(expression) ||
        ts.isTypeAssertionExpression(expression) ||
        ts.isSatisfiesExpression(expression) ||
        ts.isParenthesizedExpression(expression) ||
        ts.isNonNullExpression(expression)
    ) {
        return unwrapExpression(expression.expression);
    }
    return expression;
}

/** Module metadata must be const so that its value cannot change after the decorator is evaluated. */
function isConstDeclaration(declaration: ts.VariableDeclaration): boolean {
    return ts.isVariableDeclarationList(declaration.parent) && (declaration.parent.flags & ts.NodeFlags.Const) !== 0;
}

function staticArray(
    checker: ts.TypeChecker,
    expression: ts.Expression,
    seen = new Set<ts.Symbol>(),
): readonly ts.Expression[] {
    expression = unwrapExpression(expression);
    if (ts.isArrayLiteralExpression(expression)) {
        return expression.elements.flatMap((item) => {
            if (ts.isSpreadElement(item)) {
                if (!isStaticArray(checker, item.expression)) return [];
                return staticArray(checker, item.expression, new Set(seen));
            }
            return ts.isExpression(item) ? [item] : [];
        });
    }
    let symbol = checker.getSymbolAtLocation(expression);
    if (symbol && (symbol.flags & ts.SymbolFlags.Alias) !== 0) symbol = checker.getAliasedSymbol(symbol);
    if (!symbol || seen.has(symbol)) return [];
    seen.add(symbol);
    const declaration = symbol.valueDeclaration;
    if (
        declaration &&
        ts.isVariableDeclaration(declaration) &&
        isConstDeclaration(declaration) &&
        declaration.initializer
    )
        return staticArray(checker, declaration.initializer, seen);
    return [];
}

function isStaticArray(checker: ts.TypeChecker, expression: ts.Expression, seen = new Set<ts.Symbol>()): boolean {
    expression = unwrapExpression(expression);
    if (ts.isArrayLiteralExpression(expression)) {
        return expression.elements.every((element) =>
            ts.isSpreadElement(element)
                ? isStaticArray(checker, element.expression, new Set(seen))
                : ts.isExpression(element),
        );
    }
    let symbol = checker.getSymbolAtLocation(expression);
    if (symbol && (symbol.flags & ts.SymbolFlags.Alias) !== 0) symbol = checker.getAliasedSymbol(symbol);
    if (!symbol || seen.has(symbol)) return false;
    seen.add(symbol);
    const declaration = symbol?.valueDeclaration;
    return Boolean(
        declaration &&
            ts.isVariableDeclaration(declaration) &&
            isConstDeclaration(declaration) &&
            declaration.initializer &&
            isStaticArray(checker, declaration.initializer, seen),
    );
}

function containsAny(checker: ts.TypeChecker, type: ts.Type, seen = new Set<ts.Type>()): boolean {
    if (type.flags & ts.TypeFlags.Any) return true;
    if (seen.has(type)) return false;
    seen.add(type);
    if (type.flags & (ts.TypeFlags.Union | ts.TypeFlags.Intersection)) {
        if ((type as ts.UnionOrIntersectionType).types.some((member) => containsAny(checker, member, seen)))
            return true;
    }
    if (type.flags & ts.TypeFlags.Object) {
        if (
            ((type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) !== 0 &&
            checker.getTypeArguments(type as ts.TypeReference).some((argument) => containsAny(checker, argument, seen))
        )
            return true;
        const declarations = type.getSymbol()?.declarations ?? [];
        if (
            declarations.some((declaration) => declaration.getSourceFile().fileName.split(sep).includes('node_modules'))
        ) {
            return false;
        }
        for (const property of type.getProperties()) {
            const declaration = property.valueDeclaration ?? property.declarations?.[0];
            if (!declaration || ts.isMethodDeclaration(declaration) || ts.isMethodSignature(declaration)) continue;
            if (containsAny(checker, checker.getTypeOfSymbolAtLocation(property, declaration), seen)) return true;
        }
    }
    return false;
}

function unsupportedRpcType(checker: ts.TypeChecker, type: ts.Type, seen = new Set<ts.Type>()): string | undefined {
    if (seen.has(type)) return undefined;
    seen.add(type);
    if (type.flags & ts.TypeFlags.BigIntLike) return 'bigint';
    if (type.flags & ts.TypeFlags.ESSymbolLike) return 'symbol';
    if (checker.getSignaturesOfType(type, ts.SignatureKind.Call).length > 0) return 'function';
    if (type.flags & (ts.TypeFlags.Union | ts.TypeFlags.Intersection)) {
        for (const member of (type as ts.UnionOrIntersectionType).types) {
            const unsupported = unsupportedRpcType(checker, member, seen);
            if (unsupported) return unsupported;
        }
    }
    const typeName = type.aliasSymbol?.name ?? type.getSymbol()?.name;
    if (typeName && ['Date', 'Map', 'ReadonlyMap', 'Set', 'ReadonlySet', 'WeakMap', 'WeakSet'].includes(typeName)) {
        return typeName;
    }
    const supportedContainers = new Set(['Array', 'ReadonlyArray', 'Promise', 'PromiseLike', 'Observable']);
    const declarationFiles = [...(type.aliasSymbol?.declarations ?? []), ...(type.getSymbol()?.declarations ?? [])].map(
        (declaration) => declaration.getSourceFile().fileName.replaceAll('\\', '/'),
    );
    if (
        !supportedContainers.has(typeName ?? '') &&
        declarationFiles.some((fileName) =>
            /\/node_modules\/(?:@aws-sdk\/|aws-cdk-lib\/|constructs\/|@nestjs\/|@aws-blocks\/(?:blocks|core)\/|@types\/node\/)/.test(
                fileName,
            ),
        )
    ) {
        return `server-only dependency type ${typeName ?? 'object'}`;
    }
    if (
        (type.flags & ts.TypeFlags.Object) !== 0 &&
        ((type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) !== 0
    ) {
        for (const argument of checker.getTypeArguments(type as ts.TypeReference)) {
            const unsupported = unsupportedRpcType(checker, argument, seen);
            if (unsupported) return unsupported;
        }
    }
    if ((type.flags & ts.TypeFlags.Object) !== 0) {
        for (const property of type.getProperties()) {
            const declaration = property.valueDeclaration ?? property.declarations?.[0];
            if (!declaration || ts.isMethodDeclaration(declaration) || ts.isMethodSignature(declaration)) continue;
            const unsupported = unsupportedRpcType(
                checker,
                checker.getTypeOfSymbolAtLocation(property, declaration),
                seen,
            );
            if (unsupported) return unsupported;
        }
    }
    return undefined;
}

function symbolName(checker: ts.TypeChecker, expression: ts.Expression): string | undefined {
    if (!ts.isIdentifier(expression)) return undefined;
    let symbol = checker.getSymbolAtLocation(expression);
    if (symbol && (symbol.flags & ts.SymbolFlags.Alias) !== 0) symbol = checker.getAliasedSymbol(symbol);
    return symbol?.name;
}

function unwrapForwardRef(checker: ts.TypeChecker, expression: ts.Expression): ts.Expression {
    expression = unwrapExpression(expression);
    if (!ts.isCallExpression(expression) || symbolName(checker, expression.expression) !== 'forwardRef')
        return expression;
    const callback = expression.arguments[0];
    if (!callback || (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback))) return expression;
    const body = callback.body;
    if (ts.isExpression(body)) return unwrapExpression(body);
    if (body.statements.length !== 1 || !ts.isReturnStatement(body.statements[0]) || !body.statements[0].expression)
        return expression;
    return unwrapExpression(body.statements[0].expression);
}

function getBaseClass(checker: ts.TypeChecker, declaration: ts.ClassDeclaration): ts.ClassDeclaration | undefined {
    const clause = declaration.heritageClauses?.find((heritage) => heritage.token === ts.SyntaxKind.ExtendsKeyword);
    const base = clause?.types[0]?.expression;
    return base ? resolveClass(checker, base) : undefined;
}

function isNestModule(checker: ts.TypeChecker, node: ts.ClassDeclaration): ts.CallExpression | undefined {
    const decorator = node.modifiers
        ?.filter(ts.isDecorator)
        .find((candidate) => decoratorName(checker, candidate) === 'Module');
    if (!decorator || decoratorName(checker, decorator) !== 'Module' || !ts.isCallExpression(decorator.expression))
        return undefined;
    return decorator.expression;
}

function staticObject(
    checker: ts.TypeChecker,
    expression: ts.Expression,
    seen = new Set<ts.Symbol>(),
): ts.ObjectLiteralExpression | undefined {
    expression = unwrapExpression(expression);
    if (ts.isObjectLiteralExpression(expression)) return expression;
    let symbol = checker.getSymbolAtLocation(expression);
    if (symbol && (symbol.flags & ts.SymbolFlags.Alias) !== 0) symbol = checker.getAliasedSymbol(symbol);
    if (!symbol || seen.has(symbol)) return undefined;
    seen.add(symbol);
    const declaration = symbol.valueDeclaration;
    if (
        declaration &&
        ts.isVariableDeclaration(declaration) &&
        isConstDeclaration(declaration) &&
        declaration.initializer
    ) {
        return staticObject(checker, declaration.initializer, seen);
    }
    return undefined;
}

function staticModuleProperties(
    checker: ts.TypeChecker,
    metadata: ts.ObjectLiteralExpression,
    cwd: string,
): { name: string; value: ts.Expression }[] {
    const properties = new Map<string, ts.Expression>();
    const mergeObject = (object: ts.ObjectLiteralExpression): void => {
        for (const property of object.properties) {
            if (ts.isSpreadAssignment(property)) {
                const spreadObject = staticObject(checker, property.expression);
                if (!spreadObject) {
                    const source = property.getSourceFile();
                    const location = `${relative(cwd, source.fileName)}:${source.getLineAndCharacterOfPosition(property.getStart()).line + 1}`;
                    throw new Error(
                        `Cannot statically analyze a spread in @Module() metadata at ${location}; spread a const object literal.`,
                    );
                }
                mergeObject(spreadObject);
                continue;
            }
            if (ts.isPropertyAssignment(property)) {
                const name = property.name;
                if (ts.isIdentifier(name) || ts.isStringLiteralLike(name))
                    properties.set(name.text, property.initializer);
                else if (ts.isComputedPropertyName(name)) {
                    const expression = unwrapExpression(name.expression);
                    if (!ts.isStringLiteralLike(expression)) {
                        const source = property.getSourceFile();
                        const location = `${relative(cwd, source.fileName)}:${source.getLineAndCharacterOfPosition(property.getStart()).line + 1}`;
                        throw new Error(
                            `Cannot statically analyze a computed @Module() metadata key at ${location}; use literal property names.`,
                        );
                    }
                    properties.set(expression.text, property.initializer);
                } else {
                    const source = property.getSourceFile();
                    const location = `${relative(cwd, source.fileName)}:${source.getLineAndCharacterOfPosition(property.getStart()).line + 1}`;
                    throw new Error(
                        `Cannot statically analyze a computed @Module() metadata key at ${location}; use literal property names.`,
                    );
                }
                continue;
            }
            if (ts.isShorthandPropertyAssignment(property)) {
                properties.set(property.name.text, property.name);
                continue;
            }
            if ('name' in property && property.name && ts.isComputedPropertyName(property.name)) {
                const source = property.getSourceFile();
                const location = `${relative(cwd, source.fileName)}:${source.getLineAndCharacterOfPosition(property.getStart()).line + 1}`;
                throw new Error(
                    `Cannot statically analyze a computed @Module() metadata key at ${location}; use literal property names.`,
                );
            }
        }
    };
    mergeObject(metadata);
    return [...properties.entries()].map(([name, value]) => ({ name, value }));
}

/** Returns every return statement under a function body, without entering nested functions. */
function collectReturnStatements(node: ts.Node, found: ts.ReturnStatement[] = []): ts.ReturnStatement[] {
    if (ts.isReturnStatement(node)) found.push(node);
    ts.forEachChild(node, (child) => {
        if (!ts.isFunctionLike(child)) collectReturnStatements(child, found);
    });
    return found;
}

function relativeImport(from: string, to: string): string {
    let path = relative(dirname(from), to)
        .split(sep)
        .join('/')
        .replace(/\.mts$/, '.mjs')
        .replace(/\.cts$/, '.cjs')
        .replace(/\.tsx?$/, '.js');
    if (!path.startsWith('.')) path = `./${path}`;
    return path;
}

export interface GenerationResult {
    output: string;
    changed: boolean;
    methods: readonly string[];
    /** The TypeScript program built for this run; pass it back as `oldProgram` to reuse structure. */
    program: ts.Program;
}

export interface GenerationOptions {
    /** Program from a previous run, handed to `ts.createProgram` so TypeScript can reuse its structure. */
    oldProgram?: ts.Program;
}

/** Statically discovers controllers and writes a typed, deterministic runtime manifest. */
export async function generate(
    config: NestBlocksConfig,
    cwd = process.cwd(),
    check = false,
    options: GenerationOptions = {},
): Promise<GenerationResult> {
    const configPath = resolve(cwd, config.tsconfig ?? 'tsconfig.json');
    const configFile = ts.readConfigFile(configPath, ts.sys.readFile);
    if (configFile.error) throw new Error(ts.flattenDiagnosticMessageText(configFile.error.messageText, '\n'));
    const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, dirname(configPath));
    const program = ts.createProgram(
        parsed.fileNames,
        { ...parsed.options, experimentalDecorators: true },
        undefined,
        options.oldProgram,
    );
    const checker = program.getTypeChecker();
    const rootRef = config.rootModule.match(/^(.*)#([^#]+)$/);
    if (!rootRef) throw new Error('rootModule must use the form "./src/app.module.ts#AppModule".');
    const [, rootFile, rootClassName] = rootRef;
    if (!rootFile || !rootClassName) throw new Error('rootModule must include a file and exported class name.');
    const rootPath = resolve(cwd, rootFile);
    const rootSource = program.getSourceFile(rootPath);
    if (!rootSource) throw new Error(`Root module source was not found: ${rootPath}`);
    // Resolve the root through the module's export symbols, so `export { AppModule }` and `export default class` both work.
    const exportedClass = (symbol: ts.Symbol): ts.ClassDeclaration | undefined => {
        const target = (symbol.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(symbol) : symbol;
        return target.declarations?.find(ts.isClassDeclaration);
    };
    const moduleSymbol = checker.getSymbolAtLocation(rootSource);
    const rootExports = moduleSymbol ? checker.getExportsOfModule(moduleSymbol) : [];
    const rootExport =
        rootExports.find((symbol) => symbol.name === rootClassName) ??
        rootExports.find((symbol) => symbol.name === 'default' && exportedClass(symbol)?.name?.text === rootClassName);
    const rootClass = rootExport ? exportedClass(rootExport) : undefined;
    if (!rootClass) throw new Error(`Exported root module "${rootClassName}" was not found in ${rootPath}.`);

    const visited = new Set<ts.ClassDeclaration>();
    const controllers = new Set<ts.ClassDeclaration>();
    // Declarations from .d.ts files or node_modules (e.g. DiscoveryModule, ConfigModule.forRoot()) have no
    // readable @Module() decorator. They are opaque library modules: no controllers and no recursion.
    const isExternalClass = (declaration: ts.ClassDeclaration): boolean => {
        const source = declaration.getSourceFile();
        return source.isDeclarationFile || program.isSourceFileFromExternalLibrary(source);
    };
    const visitModule = (moduleClass: ts.ClassDeclaration): void => {
        if (visited.has(moduleClass)) return;
        visited.add(moduleClass);
        const decorator = isNestModule(checker, moduleClass);
        const moduleSource = moduleClass.getSourceFile();
        const moduleLocation = `${relative(cwd, moduleSource.fileName)}:${moduleSource.getLineAndCharacterOfPosition(moduleClass.getStart()).line + 1}`;
        if (!decorator) {
            throw new Error(
                `Cannot analyze module ${moduleClass.name?.text ?? '<anonymous>'} at ${moduleLocation}: expected a statically analyzable @Module() decorator.`,
            );
        }
        const metadataArgument = decorator?.arguments[0];
        const metadata = metadataArgument ? staticObject(checker, metadataArgument) : undefined;
        if (!metadata) {
            throw new Error(
                `Cannot statically analyze @Module() metadata for ${moduleClass.name?.text ?? '<anonymous>'} at ${moduleLocation}; use an object literal or a const object whose properties are statically known.`,
            );
        }
        visitMetadata(moduleClass, metadata);
    };
    /** Visits the imports and controllers of one module metadata object (a @Module() decorator or a dynamic module literal). */
    const visitMetadata = (owner: ts.ClassDeclaration, metadata: ts.ObjectLiteralExpression): void => {
        for (const { name: key, value } of staticModuleProperties(checker, metadata, cwd)) {
            if (key !== 'imports' && key !== 'controllers') continue;
            if (!isStaticArray(checker, value)) {
                const position = value.getStart();
                const moduleSource = owner.getSourceFile();
                const location = `${relative(cwd, moduleSource.fileName)}:${moduleSource.getLineAndCharacterOfPosition(position).line + 1}`;
                throw new Error(
                    `Cannot statically analyze ${key} in ${owner.name?.text ?? '<anonymous>'} at ${location}; use a literal array or a const array.`,
                );
            }
            for (const item of staticArray(checker, value)) {
                if (key === 'imports') {
                    visitImport(owner, item);
                    continue;
                }
                const target = resolveClass(checker, item);
                if (!target) {
                    throw new Error(
                        `Cannot resolve ${key} entry "${item.getText()}" in ${owner.name?.text ?? '<anonymous>'}; use a statically imported class reference.`,
                    );
                }
                controllers.add(target);
            }
        }
    };
    const visitImport = (owner: ts.ClassDeclaration, item: ts.Expression): void => {
        const expression = unwrapForwardRef(checker, item);
        const literal = staticObject(checker, expression);
        if (literal) {
            // An entry such as { module: DynModule, controllers: [...] } in imports.
            const moduleProperty = staticModuleProperties(checker, literal, cwd).find(
                (property) => property.name === 'module',
            );
            const moduleClass = moduleProperty ? resolveClass(checker, moduleProperty.value) : undefined;
            if (!moduleClass) {
                const source = literal.getSourceFile();
                const location = `${relative(cwd, source.fileName)}:${source.getLineAndCharacterOfPosition(literal.getStart()).line + 1}`;
                throw new Error(
                    `Cannot resolve the module of a dynamic module entry in ${owner.name?.text ?? '<anonymous>'} at ${location}; use { module: ImportedClass, ... } with a statically imported class.`,
                );
            }
            if (isExternalClass(moduleClass)) return;
            visitModule(moduleClass);
            visitMetadata(moduleClass, literal);
            return;
        }
        if (!ts.isCallExpression(expression)) {
            const target = resolveClass(checker, expression);
            if (!target) {
                throw new Error(
                    `Cannot resolve imports entry "${item.getText()}" in ${owner.name?.text ?? '<anonymous>'}; use a statically imported class reference.`,
                );
            }
            if (!isExternalClass(target)) visitModule(target);
            return;
        }
        // A call such as DynModule.register() or ConfigModule.forRoot().
        const moduleClass = resolveClass(checker, expression.expression);
        if (!moduleClass) {
            throw new Error(
                `Cannot resolve imports entry "${item.getText()}" in ${owner.name?.text ?? '<anonymous>'}; use a statically imported class reference.`,
            );
        }
        if (isExternalClass(moduleClass)) return;
        const dynamicMetadata = dynamicModuleMetadata(expression, moduleClass);
        visitModule(moduleClass);
        visitMetadata(moduleClass, dynamicMetadata);
    };
    /**
     * Reads the object literal returned by a project dynamic module method such as `static register()`.
     * Only a single return statement whose value is an object literal (or a const object) is analyzable.
     */
    const dynamicModuleMetadata = (
        call: ts.CallExpression,
        moduleClass: ts.ClassDeclaration,
    ): ts.ObjectLiteralExpression => {
        const callee = call.expression;
        const methodName = ts.isPropertyAccessExpression(callee) ? callee.name.text : undefined;
        let method: ts.MethodDeclaration | undefined;
        if (methodName !== undefined) {
            let symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(callee) ? callee.name : callee);
            if (symbol && (symbol.flags & ts.SymbolFlags.Alias) !== 0) symbol = checker.getAliasedSymbol(symbol);
            method = symbol?.declarations?.find(
                (declaration): declaration is ts.MethodDeclaration =>
                    ts.isMethodDeclaration(declaration) && declaration.body !== undefined,
            );
        }
        const returns = method?.body ? collectReturnStatements(method.body) : [];
        const returned = returns.length === 1 ? returns[0]?.expression : undefined;
        const metadata = returned ? staticObject(checker, returned) : undefined;
        if (!metadata) {
            const source = call.getSourceFile();
            const location = `${relative(cwd, source.fileName)}:${source.getLineAndCharacterOfPosition(call.getStart()).line + 1}`;
            throw new Error(
                `Cannot statically analyze dynamic module ${moduleClass.name?.text ?? '<anonymous>'}.${methodName ?? '<call>'}() at ${location}; the method must return one object literal with module, controllers and imports.`,
            );
        }
        return metadata;
    };
    visitModule(rootClass);

    const methods: FoundMethod[] = [];
    for (const controller of controllers) {
        const seenMembers = new Set<string>();
        let declaration: ts.ClassDeclaration | undefined = controller;
        while (declaration) {
            const source = declaration.getSourceFile();
            for (const member of declaration.members) {
                if (!ts.isMethodDeclaration(member) || !member.name) continue;
                if (!ts.isIdentifier(member.name) && !ts.isStringLiteral(member.name)) {
                    if (
                        member.modifiers?.some(
                            (modifier) => ts.isDecorator(modifier) && decoratorName(checker, modifier) === 'RpcMethod',
                        )
                    ) {
                        const location = `${relative(cwd, source.fileName)}:${source.getLineAndCharacterOfPosition(member.getStart()).line + 1}`;
                        throw new Error(
                            `Computed method names cannot be exposed through @RpcMethod(): ${controller.name?.text}.${member.name.getText()} at ${location}.`,
                        );
                    }
                    continue;
                }
                const methodName = member.name.text;
                if (seenMembers.has(methodName)) continue;
                seenMembers.add(methodName);
                const name = rpcName(checker, member, cwd);
                if (name === undefined) continue;
                const signature = `${relative(cwd, source.fileName)}:${source.getLineAndCharacterOfPosition(member.getStart()).line + 1}`;
                if (!name.trim())
                    throw new Error(
                        `RPC method name cannot be empty: ${controller.name?.text}.${methodName} at ${signature}.`,
                    );
                if (isReservedRpcName(name))
                    throw new Error(
                        `RPC method name "${name}" is reserved and cannot be exposed: ${controller.name?.text}.${methodName} at ${signature}.`,
                    );
                if (
                    member.modifiers?.some((modifier) =>
                        [
                            ts.SyntaxKind.PrivateKeyword,
                            ts.SyntaxKind.ProtectedKeyword,
                            ts.SyntaxKind.StaticKeyword,
                        ].includes(modifier.kind),
                    )
                ) {
                    throw new Error(
                        `RPC method ${controller.name?.text}.${methodName} must be a public instance method (${signature}).`,
                    );
                }
                if (
                    [
                        'onModuleInit',
                        'onApplicationBootstrap',
                        'onModuleDestroy',
                        'beforeApplicationShutdown',
                        'onApplicationShutdown',
                    ].includes(methodName)
                ) {
                    throw new Error(
                        `Nest lifecycle hook ${controller.name?.text}.${methodName} cannot be exposed as an RPC method (${signature}).`,
                    );
                }
                if (member.typeParameters?.length)
                    throw new Error(
                        `Generic RPC methods are unsupported: ${controller.name?.text}.${methodName} at ${signature}.`,
                    );
                if (member.parameters.some((parameter) => parameter.dotDotDotToken))
                    throw new Error(
                        `Rest parameters are unsupported for RPC method ${controller.name?.text}.${methodName} at ${signature}.`,
                    );
                if (member.parameters[0]?.name.getText() === 'this')
                    throw new Error(
                        `Explicit this parameters are unsupported for RPC method ${controller.name?.text}.${methodName} at ${signature}.`,
                    );
                const overloads = declaration.members.filter(
                    (candidate): candidate is ts.MethodDeclaration =>
                        ts.isMethodDeclaration(candidate) && candidate.name?.getText() === member.name?.getText(),
                );
                if (overloads.length > 1)
                    throw new Error(
                        `Overloaded RPC methods are unsupported: ${controller.name?.text}.${methodName} at ${signature}.`,
                    );
                const contextPositions = (member.parameters ?? []).flatMap((parameter, index) =>
                    parameter.modifiers?.some(ts.isDecorator) &&
                    parameter.modifiers.some(
                        (modifier) => ts.isDecorator(modifier) && decoratorName(checker, modifier) === 'RpcContext',
                    )
                        ? [index]
                        : [],
                );
                let optionalClientArgumentSeen = false;
                for (const [index, parameter] of member.parameters.entries()) {
                    if (contextPositions.includes(index)) continue;
                    const optional = Boolean(parameter.questionToken || parameter.initializer);
                    if (!optional && optionalClientArgumentSeen) {
                        throw new Error(
                            `Optional RPC arguments must trail required arguments: ${controller.name?.text}.${methodName} at ${signature}.`,
                        );
                    }
                    optionalClientArgumentSeen ||= optional;
                    const parameterType = checker.getTypeAtLocation(parameter);
                    const unsupported = unsupportedRpcType(checker, parameterType);
                    if (unsupported) {
                        throw new Error(
                            `RPC argument "${parameter.name.getText()}" uses non-JSON type ${unsupported}: ${controller.name?.text}.${methodName} at ${signature}. Convert it to a JSON-safe type.`,
                        );
                    }
                    if (containsAny(checker, parameterType)) {
                        throw new Error(
                            `RPC argument "${parameter.name.getText()}" contains any: ${controller.name?.text}.${methodName} at ${signature}. Add explicit, resolvable types.`,
                        );
                    }
                    if (checker.getSignaturesOfType(parameterType, ts.SignatureKind.Call).length > 0) {
                        throw new Error(
                            `Function-valued RPC arguments are unsupported: ${controller.name?.text}.${methodName} at ${signature}.`,
                        );
                    }
                }
                const methodSignature = checker.getSignatureFromDeclaration(member);
                if (!methodSignature)
                    throw new Error(
                        `Cannot resolve RPC signature: ${controller.name?.text}.${methodName} at ${signature}.`,
                    );
                const returnType = checker.getReturnTypeOfSignature(methodSignature);
                const unsupportedReturn = unsupportedRpcType(checker, returnType);
                if (unsupportedReturn) {
                    throw new Error(
                        `RPC return value uses non-JSON type ${unsupportedReturn}: ${controller.name?.text}.${methodName} at ${signature}. Convert it to a JSON-safe type.`,
                    );
                }
                if (containsAny(checker, returnType)) {
                    throw new Error(
                        `RPC return type contains any: ${controller.name?.text}.${methodName} at ${signature}. Add an explicit, resolvable return type.`,
                    );
                }
                if (checker.getSignaturesOfType(returnType, ts.SignatureKind.Call).length > 0) {
                    throw new Error(
                        `Function-valued RPC results are unsupported: ${controller.name?.text}.${methodName} at ${signature}.`,
                    );
                }
                // Destructured parameters get a generated name; it must not clash with a real parameter name.
                const parameterNames = new Set(
                    member.parameters.flatMap((parameter) =>
                        ts.isIdentifier(parameter.name) ? [parameter.name.text] : [],
                    ),
                );
                const clientPositions = member.parameters.flatMap((parameter, index) => {
                    if (contextPositions.includes(index)) return [];
                    let name = ts.isIdentifier(parameter.name) ? parameter.name.text : `arg${index}`;
                    if (!ts.isIdentifier(parameter.name)) {
                        while (parameterNames.has(name)) name = `_${name}`;
                        parameterNames.add(name);
                    }
                    return [
                        {
                            index,
                            name,
                            optional: Boolean(parameter.questionToken || parameter.initializer),
                        },
                    ];
                });
                const requiredArguments = member.parameters.filter(
                    (parameter, index) =>
                        !contextPositions.includes(index) && !parameter.questionToken && !parameter.initializer,
                ).length;
                methods.push({
                    name,
                    method: methodName,
                    controller,
                    source,
                    contextPositions,
                    clientPositions,
                    parameterCount: member.parameters.length,
                    requiredArguments,
                    line: source.getLineAndCharacterOfPosition(member.getStart()).line + 1,
                });
            }
            declaration = getBaseClass(checker, declaration);
        }
    }
    methods.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const collisions = new Map<string, FoundMethod[]>();
    for (const method of methods) collisions.set(method.name, [...(collisions.get(method.name) ?? []), method]);
    const duplicate = [...collisions.entries()].find(([, entries]) => entries.length > 1);
    if (duplicate) {
        const [name, entries] = duplicate;
        const details = entries
            .map(
                (entry) =>
                    `  ${entry.controller.name?.text}.${entry.method} (${relative(cwd, entry.source.fileName)}:${entry.line})`,
            )
            .join('\n');
        throw new Error(`Duplicate RPC method: "${name}"\n${details}`);
    }

    const outputPath = resolve(cwd, config.output ?? './src/generated/nest-blocks.ts');
    const importEntries = new Map<ts.ClassDeclaration, { alias: string; controllerName: string; path: string }>();
    methods.forEach(({ controller, source }, index) => {
        if (!controller.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) {
            throw new Error(
                `RPC controller ${controller.name?.text ?? '<anonymous>'} must be exported for lazy manifest resolution (${relative(cwd, source.fileName)}:${source.getLineAndCharacterOfPosition(controller.getStart()).line + 1}).`,
            );
        }
        const isDefault = controller.modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword);
        importEntries.set(controller, {
            alias: `RpcController${index}`,
            // `default as X` imports a default export; the manifest then reads module.default.
            controllerName: isDefault ? 'default' : (controller.name?.text ?? 'default'),
            path: relativeImport(outputPath, controller.getSourceFile().fileName),
        });
    });
    const imports = [
        ...new Set(
            [...importEntries.values()].map(
                (item) => `import type { ${item.controllerName} as ${item.alias} } from ${JSON.stringify(item.path)};`,
            ),
        ),
    ].join('\n');
    const lines = [
        '// AUTO-GENERATED by nestjs-aws-blocks. Do not edit.',
        "import { defineRpcManifest } from 'nestjs-aws-blocks/manifest';",
        imports,
        '',
        'export type GeneratedRpcContract = {',
    ];
    for (const entry of methods) {
        const imported = importEntries.get(entry.controller);
        if (!imported) throw new Error(`Missing generated import for ${entry.controller.name?.text ?? 'controller'}.`);
        const args = entry.clientPositions
            .map(
                ({ index, name, optional }) =>
                    `${name}${optional ? '?' : ''}: Parameters<typeof ${imported.alias}.prototype[${JSON.stringify(entry.method)}]>[${index}]`,
            )
            .join(', ');
        lines.push(
            `  ${JSON.stringify(entry.name)}: (${args}) => ReturnType<typeof ${imported.alias}.prototype[${JSON.stringify(entry.method)}]>;`,
        );
    }
    lines.push(
        '};',
        '',
        'type RpcOutput<T> = T extends PromiseLike<infer R>',
        '  ? RpcOutput<R>',
        "  : T extends import('rxjs').Observable<infer R> ? RpcOutput<R> : T;",
        '',
        'export type GeneratedRpcClient = {',
    );
    for (const entry of methods) {
        const imported = importEntries.get(entry.controller);
        if (!imported) throw new Error(`Missing generated import for ${entry.controller.name?.text ?? 'controller'}.`);
        const args = entry.clientPositions
            .map(
                ({ index, name, optional }) =>
                    `${name}${optional ? '?' : ''}: Parameters<typeof ${imported.alias}.prototype[${JSON.stringify(entry.method)}]>[${index}]`,
            )
            .join(', ');
        lines.push(
            `  ${JSON.stringify(entry.name)}: (${args}) => Promise<RpcOutput<ReturnType<typeof ${imported.alias}.prototype[${JSON.stringify(entry.method)}]>>>;`,
        );
    }
    lines.push(
        '};',
        '',
        'export const rpcManifest = defineRpcManifest<GeneratedRpcContract>({',
        '  version: 1,',
        '  methods: {',
    );
    for (const entry of methods) {
        const imported = importEntries.get(entry.controller);
        if (!imported) throw new Error(`Missing generated import for ${entry.controller.name?.text ?? 'controller'}.`);
        lines.push(
            `    [${JSON.stringify(entry.name)}]: { resolveController: () => import(${JSON.stringify(imported.path)}).then((module) => module.${imported.controllerName}), methodName: ${JSON.stringify(entry.method)}, contextParameters: ${JSON.stringify(entry.contextPositions)}, parameterCount: ${entry.parameterCount}, requiredArguments: ${entry.requiredArguments} },`,
        );
    }
    lines.push('  },', '});', '');
    const contents = lines.join('\n');
    let current: string | undefined;
    try {
        current = await readFile(outputPath, 'utf8');
    } catch {
        /* absent output is stale */
    }
    const changed = current !== contents;
    if (check) {
        if (changed)
            throw new Error(
                `Generated RPC manifest is stale: ${relative(cwd, outputPath)}. Run "nestjs-aws-blocks generate".`,
            );
    } else if (changed) {
        await mkdir(dirname(outputPath), { recursive: true });
        const temporary = `${outputPath}.tmp-${process.pid}`;
        await writeFile(temporary, contents, 'utf8');
        await rename(temporary, outputPath);
    }
    return { output: outputPath, changed, methods: methods.map(({ name }) => name), program };
}
