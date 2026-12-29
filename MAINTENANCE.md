# Maintaining blivechat-say

## Update the speech library in CI

The [Test workflow](.github/workflows/test.yml) checks out `litomore-live/voices` beside the plugin at a pinned commit. When the plugin needs a newer version, [run the tests](CONTRIBUTING.md#run-tests) with that revision in the sibling checkout. Set the `ref` in **Check out the sibling speech library** to the tested commit SHA. Check that the **Plugin and UI** job passes.

## Publish the console demo

The [Pages workflow](.github/workflows/pages.yml) builds and deploys the [static demo](https://litomore-live.github.io/blivechat-say/) on pushes to `main` that match its path filters. These include UI sources, shared demo inputs, dependency manifests, the [sharing image](docs/social-preview.png) and the workflow itself. If the build starts reading another file outside those paths, add it to the filter.

[Preview the demo locally](CONTRIBUTING.md#preview-the-static-demo) before publishing. The workflow runs the demo tests, builds the static site and uploads only `ui/demo-dist/`. After deployment, check the [Services page](https://litomore-live.github.io/blivechat-say/#services) and [sharing image](https://litomore-live.github.io/blivechat-say/social-preview.png).
