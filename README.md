# @skybrush.js

This is a monorepo containing multiple JavaScript libraries that are commonly
used in desktop applications of the Skybrush suite.

Each library has its own licensing terms; most of the libraries are MIT
licensed, but there are a few that are licensed under the GNU General Public
License. Refer to the individual `LICENSE` files within the packages to
understand the licensing of an individual library.

Join our [Discord server](https://skybrush.io/r/discord) for announcements and
community support.

## Running unit tests

We use `jest` for unit tests. `jest` can be executed from the _root_ of the
monorepo to test all projects, or from an individual package to run the
unit test of that package only.

Packages need to be _built_ (with `npm run build` on a per-package basis, or
`npx lerna run build` for all packages) before the tests can be run. This is
because the tests run against the transpiled code, not the source code.

## Linting

We use ESLint with type-aware rules. Run `npx eslint .` from the root of the
monorepo to lint all packages.

Linting does not work in a fresh checkout until all the packages are built:

```sh
yarn install
npx lerna run build
npx eslint .
```

There are two reasons for this:

- The ESLint configuration of the monorepo is imported from the built version
  of the `@skybrush/eslint-config` package. ESLint fails to start if that
  package has not been built yet.

- The type-aware rules need the type declarations of the packages. The tests
  import the transpiled code from `dist/`, and the packages import each other
  via their built versions. Without a build, ESLint reports spurious errors
  about types that could not be resolved.

ESLint uses the built version of `@skybrush/eslint-config`, not its source
code. Rebuild the package after changing it.
