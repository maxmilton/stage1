# Examples

- Keep each app runnable with `bun start` and buildable with `bun run build` from its own directory after one root install.
- Use the checked-out Stage1 package and select the smallest tier that demonstrates the pattern. Keep the tier comparisons behaviourally equivalent.
- Register each app once in [gallery/catalogue.ts](gallery/catalogue.ts). Keep navigation in the build and app code in the app. Prefer native controls, local fixtures and small HTML shells.
- Put behavioural tests beside the app and browser smoke tests in `test/examples/`. Run them from the repository root for the shared test setup. Keep `disposable` in its own TypeScript program because it augments Stage1 types.
- Run the root build, tests and lint before the gallery build, then run `bun run test:examples`. Build apps individually when changing their entry points.
