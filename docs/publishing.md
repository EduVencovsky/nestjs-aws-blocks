# Publishing

The repository is prepared for npm Trusted Publishing, but the package has not been published.

## One-time setup

1. Create the GitHub repository `nestjs-aws-blocks` under the intended owner.
2. Create the unscoped npm package `nestjs-aws-blocks` and configure its Trusted Publisher as GitHub Actions, using the repository owner, repository name, and workflow filename `release.yml`.
3. Keep the GitHub Actions workflow permissions `contents: read` and `id-token: write`. Do not add an npm write token.

npm Trusted Publishing requires npm CLI 11.5.1+ and Node 22.14.0+. The release workflow installs that npm CLI version and uses Node 22. See [npm's Trusted Publishing instructions](https://docs.npmjs.com/trusted-publishers/).

## Package checks

`npm run lint:package` runs [publint](https://publint.dev) on the packed package. `npm run lint:types` runs [Are the Types Wrong](https://arethetypeswrong.github.io) with the `esm-only` profile, since the package is ESM only. Both run in CI after `npm run build`. The `esm-only` profile ignores CommonJS resolution results, which do not apply to a package that declares `"type": "module"`.

## Changesets

Contributors record each user-visible change with `npm run changeset`, which writes a file under `.changeset/`. Commit that file with the change. Before a release, `npx changeset version` applies the pending files to the package version and `CHANGELOG.md`.

Release workflow `release.yml` is unchanged and still runs when a GitHub Release is published.

## Tooling not adopted

The spec prefers pnpm, tsdown and Vitest. This repository keeps npm, `tsc` and `node:test`, because the repository rules fix the `npm run typecheck`, `npm test` and `npm run build` commands and the release workflow uses npm. Migrating would change release tooling without fixing a defect.

## Release process

1. Update `CHANGELOG.md` and the package version following semantic versioning, or run `npx changeset version` when changeset files are pending.
2. Run the CI commands locally and push the release commit.
3. Create and publish a GitHub Release. That event runs `.github/workflows/release.yml`, repeats verification, builds and packs the package, then publishes with provenance.
4. Confirm the npm release and provenance statement in the registry.

The workflow does not run for pull requests. Cloud deployment is not part of npm publishing.
