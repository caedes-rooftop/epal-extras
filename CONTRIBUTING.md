# Contributing to E-PAL Extras

Thanks for helping! You don't need to write code: testing, reporting bugs and suggesting features all count.

The easiest place to talk is the [Rooftop Garden Discord](https://discord.gg/8E28UjY7Te).

- [Report a bug](#report-a-bug)
- [Suggest a feature](#suggest-a-feature)
- [Change the code](#change-the-code)

## Report a bug

Post it in **#bug-reports** on Discord, or [open an issue](https://github.com/caedes-rooftop/epal-extras/issues). Refresh your E-PAL tab first and check whether someone already reported it. Then tell us:

1. Your browser and its version
2. The version of E-PAL Extras, shown on your browser's extensions page
3. What you did, step by step
4. What happened, and what you expected instead
5. Any red lines that mention `E-PAL Extras` in the console (**F12**, then **Console**)

**Keep private things private.** Hide other people's names, pictures and chats in screenshots. Never post passwords, cookies, tokens or HAR files.

## Suggest a feature

Post it in **#ideas** on Discord, or open an issue. Say what you'd like, why, and where on E-PAL it would show up.

## Change the code

For anything bigger than a small fix, talk about it first in **#dev-talk** or an issue, so that nobody does work that can't be used.

### Try your changes

There is nothing to install and no build step while you work.

1. Fork the repository and clone your fork.
2. Open `chrome://extensions`, switch on **Developer mode**, click **Load unpacked** and choose the folder that has `manifest.json` in it.
3. Switch off the store version while you test, so the two don't run at once.
4. After each change, press the reload button on the extension's card and refresh your E-PAL tab.

For Firefox, run `python3 build.py` and load the `.xpi` from `dist/` as described in the [README](README.md#firefox).

### Where things are

| File | What it does |
|---|---|
| `settings.js` | The list of features and their switches |
| `popup.html`, `popup.js` | The window behind the extension's button |
| `content.js` | Bigger stickers |
| `giftall.js` | Gifting a whole lobby |
| `volume.js` | The volume slider |
| `luckydraw.js` | eMeow auto-draw |
| `ignore.js` | Ignoring people |
| `voice.js` | Muting and volume. Runs inside E-PAL's own page, as only that can reach the voices |
| `build.py` | Makes the packages for Chrome and Firefox |

Most features have a `.css` file with the same name.

### What to keep to

- **Privacy:** collect nothing, and send nothing to anyone but E-PAL.
- **Permissions:** `storage` and `epal.gg` only. If you think a feature needs more, ask first.
- **Nothing by surprise:** anything that spends or sends something starts with the user's own click, and gifting a lobby asks for confirmation.
- **Be gentle with E-PAL:** keep the waiting times between draws and gifts, and slow down when E-PAL says it's too frequent.
- **A switch for every feature:** add new ones to the list in `settings.js`, and make switching them work at once, without a refresh.
- **Plain JavaScript and CSS:** no libraries or frameworks.
- **Expect E-PAL to change:** if something on the page isn't found, do nothing rather than guess. Put selectors at the top of the file with a short comment.
- **Match the code around it,** and use comments to explain why, not what.

### Before you open a pull request

There are no automated tests, so please try it by hand:

- [ ] The feature works on E-PAL, and so do the others near it
- [ ] Its switch turns it off and on again without a refresh
- [ ] There are no new errors in the console
- [ ] `python3 build.py` runs without errors
- [ ] The README is up to date if something changed for users

Keep each pull request to one change. Say what it does, why, and which browsers you tried it in, and add a screenshot if it can be seen. Leave the version number as it is; it changes with each release.

By opening a pull request, you agree that your change may be published as part of E-PAL Extras.

## Be kind

Treat people well here and on Discord. E-PAL Extras is unofficial, so please don't contact E-PAL's support about it.
