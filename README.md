# prune

A small [Plasmo](https://docs.plasmo.com/)-based brower extension to help you manage your garden of tabs.

## Available on

[🌈 Chrome](https://chromewebstore.google.com/detail/prune/gblddboefgbljpngfhgekbpoigikbenh) - [🦊 Firefox](https://addons.mozilla.org/firefox/addon/prune-tabs/) - [🧭 Safari](https://apps.apple.com/app/prune-your-tabs/id6503263467) - [🌊 Edge](https://microsoftedge.microsoft.com/addons/detail/ideengngoaeoamicacnpipkdmpledphd) - [🎭 Opera](https://addons.opera.com/extensions/details/prune/)

## Features

> [!IMPORTANT] 
> Some features may not be available due to varying support of extension APIs across browsers

- Prevents opening duplicate tabs, `prune` will focus the original for you if you already have it opened.
- Removes old tabs, `prune` only closes a tab when you haven't _used_ it (focused it, or loaded a page in it) for more than `X` days. The tabs you are using are never touched: the active tab, pinned tabs, tabs playing audio, and tabs you just visited all stay put.
- Groups stale tabs, `prune` moves tabs you haven't used in `Y` days into a collapsed tab group named `🕒 old tabs`, under the same rule, so a tab you are actually working in stays where it is. -- credit to [@jlo](https://github.com/jeffreyolio) for the prompt to investigate using the tab groups API
- Undoes its own work, every tab `prune` closes or moves is listed under `recently pruned` in the popup, newest first, one click away from being reopened or taken back out of its group.
- Limits number of visible tabs, `prune` can automatically group/remove least recently used tabs if you reach your pre-defined limit
- Bookmarks tabs before removing, `prune` can bookmark any tabs it would've closed, keeping them around a bit longer. -- suggested by [@valyagolev](https://github.com/valyagolev)
- Tips! Help support `prune`'s developer

As `prune` grows it might help you do _even_ more.

## Contributions

Check out the [code of conduct](CODE_OF_CONDUCT.md) and [contributing](CONTRIBUTING.md).

<!--- ### Translations

Speak another language and want to help others use prune? [Help translate prune](https://weblate.prune.lol/engage/prune/). -->

## Getting Started

Install dependencies:

```bash
pnpm install
```

Run the development server:

```bash
pnpm dev
```

Open your browser and load the appropriate development build. For example, if you are developing for the chrome browser, using manifest v3, use: `build/chrome-mv3-dev`.

## Making production build

Run the following:

```bash
pnpm build
```

### Safari

For creating the Safari XCode project, run:

```bash
cd build && xcrun safari-web-extension-converter safari-mv3-prod
```

## Submit to the webstores

> [!WARNING]  
> Opera and Safari extensions are not automatically published. You will need to manually submit your build to the respective webstore.

Execute the [`publish`](.github/workflows/publish.yml) workflow

