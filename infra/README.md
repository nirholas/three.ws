# three.ws AWS Infrastructure

CDK stack for the three.ws AWS resources. Deploys to account `155407237916`, region `us-east-1`.

All resources are tagged with the `awsApplication` key pointing to the three.ws MyApplications ARN, so they surface in the [AWS console dashboard](https://us-east-1.console.aws.amazon.com/systems-manager/appmanager/application/AWS_AppRegistry_Application-three.ws).

## Resources

| Resource | ID | Purpose |
|---|---|---|
| S3 Bucket | `3d-agent-avatars` | 3D avatar uploads (used by `api/_lib/r2.js`) |
| CloudWatch Log Group | `/three-ws/api` | API observability |
| AppRegistry Association | — | Links this stack to the MyApplications entry |

## First-time setup

```bash
cd infra
npm install
npx cdk bootstrap aws://155407237916/us-east-1   # once per account/region
```

## Deploy

```bash
cd infra
npm run deploy
```

## If the S3 bucket already exists

If `3d-agent-avatars` was created outside CDK, import it instead of re-creating:

```bash
cd infra
npx cdk import ThreeWsStack
```

CDK will prompt you to confirm the bucket name, then take it under management.

## Diff

```bash
cd infra
npm run diff
```

## Patched bundled dependency

`aws-cdk-lib` ships its own copy of `minimatch` 11.0.9 inside its tarball, so an npm `overrides` entry cannot replace it, and no `aws-cdk-lib` release bundles a fixed copy yet. That version has GHSA-3924-r96c-gp9w: a `__proto__` key in one caller's options poisons the shared matcher cache, and later option-less callers inherit those options. `patches/aws-cdk-lib++minimatch+11.0.9.patch` applies the minimatch 11.0.10 fix to both builds of the bundled copy, and the `postinstall` script (`patch-package`) applies it on every `npm install` or `npm ci`.

```bash
cd infra
npm test   # fails if the patch was not applied
```

`npm audit` still lists the two low findings (`aws-cdk-lib` and its bundled `minimatch`), because the lockfile records the bundled version string, not the patched code. When an `aws-cdk-lib` release bundles minimatch 11.0.10 or later, `patch-package` reports the patch as no longer applicable: upgrade, delete the patch file, and keep the test.
