# Chrome Web Store: what to fill in

The repository has to be public first, or the privacy link won't open.

## Package

`dist/epal-extras-1.1.1-chrome.zip` (made by `python3 build.py`). The name, version and short description come from it.

## Store listing

| Field | What to enter |
|---|---|
| Description | All of `store/description.txt` |
| Category | Social Networking, or Tools |
| Language | English |
| Store icon | `icons/icon128.png` |
| Screenshots | `store/1-ignore.png` to `store/5-popup.png`, in that order |
| Small promo tile (optional) | `store/promo-small.png` |
| Homepage URL | `https://github.com/caedes-rooftop/epal-extras` |
| Support URL | `https://github.com/caedes-rooftop/epal-extras/issues` |
| Mature content | No |

## Privacy

**Single purpose**

> Adds convenience features to the E-PAL website: hiding ignored people, volume per person, lobby gifting, auto-draw and larger stickers.

**Why `storage` is needed**

> Saves the user's settings, ignore list and chosen volumes in their browser.

**Why access to the site is needed**

> Needed to add these features to E-PAL's pages. The extension hides ignored people, adds a volume slider to lobby profiles, adds buttons to the gift and Lucky Draw windows, and enlarges stickers there. It runs on epal.gg only.

**Remote code:** No, I am not using remote code.

**Data use**

Nothing is sent to the developer, but names and user ids are saved in the browser and the extension works with what is on the page. The careful answer is to tick:

- [x] Personally identifiable information (names and user ids of ignored people, user ids of people whose volume you changed, and your own user id)
- [x] Website content (it reads and changes E-PAL's pages)

Leave the others empty. Then tick all three statements at the end. They are true for this extension:

- [x] Data is not sold or passed on to third parties, outside of the approved use cases
- [x] Data is not used or passed on for purposes unrelated to the single purpose
- [x] Data is not used or passed on to determine creditworthiness or for lending

**Privacy policy URL**

`https://github.com/caedes-rooftop/epal-extras/blob/main/PRIVACY.md`

## Test instructions for the reviewer

> The extension only works on https://www.epal.gg and most of it needs a free E-PAL account.
> 1. Sign in, then click the extension's button to see the switches.
> 2. Ignoring: open any lobby, click the extension's button, choose "Ignore someone" and click a person's picture. They are hidden from chat and covered on mic. Use "Stop ignoring" in the extension's window to undo it.
> 3. Stickers: point at a sticker in lobby chat, then click it.
> 4. Lobby gifting: open the gift window in a lobby and choose the Backpack tab. "All in lobby" appears there. Nothing is sent before you confirm.
> 5. Volume: in a lobby, click someone else who is on mic and move the Volume slider in their profile.
> 6. Lucky Draw: open it and tick "Auto" on a draw button. Nothing is drawn until you press that button.

## Visibility

- **Alpha:** Private. Add your testers' Google account addresses as trusted testers in the account settings of the dashboard. Only they can install it.
- **Later:** Unlisted (anyone with the link) or Public.

## Last look before you submit

- [ ] The Chrome zip was tried in Chrome
- [ ] The privacy link opens in a private window
- [ ] After it's published, update the install steps in `README.md`
