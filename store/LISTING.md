# Chrome Web Store: what to fill in

Push to GitHub first, so that the privacy policy the store links to is the current one.

## If an earlier version is already there

- **Draft, never submitted:** upload the new zip under **Package** and replace the texts and screenshots.
- **Waiting for review:** choose **Cancel review** in the dashboard first, then do the same. It goes to the back of the queue.
- **Published:** upload the new zip under **Package**, update the rest and submit. The old version stays up until the new one is approved.

## Package

`dist/epal-extras-1.1.1-chrome.zip` (made by `python3 build.py`). The name, version and short description come from it.

## Store listing

| Field | What to enter |
|---|---|
| Description | All of `store/description.txt` |
| Category | Social Networking, or Tools |
| Language | English |
| Store icon | `icons/icon128.png` |
| Screenshots | `1-sticker.png`, `2-gift.png`, `3-volume.png`, `4-draw.png`, `5-ignore.png` in `store/`, in that order (5 is the most the store takes) |
| Small promo tile (optional) | `store/promo-small.png` |
| Homepage URL | `https://github.com/caedes-rooftop/epal-extras` |
| Support URL | `https://github.com/caedes-rooftop/epal-extras/issues` |
| Mature content | No |

## Privacy

**Single purpose**

> Adds convenience features to the E-PAL website: larger stickers, lobby gifting, volume per person, eMeow auto-draw and hiding ignored people.

**Why `storage` is needed**

> Saves the user's settings, ignore list and chosen volumes in their browser.

**Why access to the site is needed**

> Needed to add these features to E-PAL's pages. The extension enlarges stickers, adds buttons to the gift window, a volume slider to lobby profiles and Auto boxes to the eMeow (Lucky Draw) window, and hides ignored people. It runs on epal.gg only.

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
> 2. Stickers: point at a sticker in lobby chat, then click it.
> 3. Lobby gifting: open the gift window in a lobby and choose the Backpack tab. "All in lobby" appears there. Nothing is sent before you confirm.
> 4. Volume: in a lobby, click someone else who is on mic and move the Volume slider in their profile. Only that person gets quieter or louder, and only for you.
> 5. eMeow auto-draw: open the Lucky Draw window and tick "Auto" on a draw button. Nothing is drawn until you press that button.
> 6. Ignoring: open any lobby, click the extension's button, choose "Ignore someone" and click a person's picture. They are hidden from chat and covered on mic. Use "Stop ignoring" in the extension's window to undo it.

## Visibility

- **Alpha:** Private. Add your testers' Google account addresses as trusted testers in the account settings of the dashboard. Only they can install it.
- **Later:** Unlisted (anyone with the link) or Public.

## Last look before you submit

- [ ] The Chrome zip was tried in Chrome
- [ ] The privacy link opens in a private window
- [ ] After it's published, update the install steps in `README.md`
