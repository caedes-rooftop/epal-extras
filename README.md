# E-PAL Extras

**[Get it from the Chrome Web Store](https://chromewebstore.google.com/detail/e-pal-extras/omcmgohhekpgheknkgbphekcgecenlho)** · **[Join the Discord](https://discord.gg/8E28UjY7Te)**

A browser extension that adds what's missing on [E-PAL](https://www.epal.gg) (EPAL): enlarge stickers, gift a whole lobby at once, set volumes individually in lobbies, let eMeow draws run by themselves, and ignore people without them knowing.

Works in Chrome 111 or newer (and browsers based on it, such as Edge and Brave) and Firefox 128 or newer.

> Unofficial. Not made by, affiliated with or supported by E-PAL.

- [Features](#features)
- [Install](#install)
- [How to use it](#how-to-use-it)
- [Good to know](#good-to-know)
- [Privacy](#privacy)
- [If something doesn't work](#if-something-doesnt-work)
- [Contributing](#contributing)

## Features

### Bigger stickers
- Point at a sticker in lobby chat to enlarge it, or click it to see it very large

### Gift a whole lobby
- **All in lobby** in E-PAL's own gift window adds everyone who is there
- Leave out anyone you like before sending
- Asks before anything is sent, then shows live progress, who received it and who was missed
- Backpack gifts only, one each, up to 100 people at a time

### Volume per person
- Make one person on mic quieter or louder with a slider, only for you
- Remembered for each person; E-PAL's own volume control keeps working

### eMeow auto-draw
- An **Auto** box on the free draws and on the ev draws
- Shows each result before drawing again, and slows down if E-PAL says it's too frequent
- Stops by itself when draws or ev run out, or if the ev price changes

### Ignore people
Only you see the difference. Nothing is sent to E-PAL, and they are not told.

- **Hidden:** their direct messages, lobby chat lines, entrances, notifications, posts, comments, cards, and rows in lists such as following and followers
- **Covered on mic:** their picture, frame, name and medals are blacked out
- **Muted on mic:** you don't hear them; everyone else does
- **Covered in your wallet:** transactions stay, and a **Show** button reveals the name
- **Left out** when you gift everyone in a lobby

### Your choice
- Every feature has its own switch behind the extension's button, and changes apply at once

## Install

### Chrome, Edge, Brave
1. Open [E-PAL Extras in the Chrome Web Store](https://chromewebstore.google.com/detail/e-pal-extras/omcmgohhekpgheknkgbphekcgecenlho) and add it to your browser.
2. Click the puzzle piece in the toolbar and pin **E-PAL Extras**.
3. Refresh any E-PAL tabs you have open.

### Chrome, Edge, Brave: from a zip
Only needed for a version that isn't in the store yet. It counts as a separate extension, so it starts with its own settings and ignore list. Remove or switch off the store one while you use it.

1. Unzip `epal-extras-1.1.2-chrome.zip` into a folder you will keep. The browser runs the extension from there.
2. Open `chrome://extensions` (`edge://extensions` in Edge, `brave://extensions` in Brave).
3. Switch on **Developer mode**.
4. Click **Load unpacked** and choose the folder that has `manifest.json` in it.
5. Click the puzzle piece in the toolbar and pin **E-PAL Extras**.
6. Refresh any E-PAL tabs you have open.

### Firefox
1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on** and choose `epal-extras-1.1.2-firefox.xpi`. No need to unzip it.
3. Refresh any E-PAL tabs you have open.

Firefox removes temporary add-ons when it closes, so this has to be done again each time, and your settings may be lost. A permanent install needs a version signed by Mozilla.

### Update
From the Chrome Web Store, updates arrive by themselves. If you installed from a zip, replace the files in the same folder with the new ones, press the reload button on the extension's card, and refresh your E-PAL tabs. In Firefox, load the new file the same way as the first time. **Don't remove the extension first:** that deletes your ignore list and settings.

## How to use it

### Switch features on and off
Click the **E-PAL Extras** button in the toolbar. Everything is on to begin with. Switching off *Hide ignored people* shows everyone again but keeps your list.

### Stickers
In lobby chat, point at a sticker to enlarge it. Click it for the largest size, and click anywhere or press **Esc** to close.

### Gift everyone in a lobby
1. In the lobby, open E-PAL's gift window and choose the **Backpack** tab.
2. Pick a gift and leave the quantity at **1**.
3. Click **All in lobby**. Click a picture to leave that person out.
4. Press E-PAL's **Gift** button, check the number, and confirm.

Stay in the lobby until it's done. Press **Stop** to end early; gifts already sent can't be taken back. If someone is marked *Not confirmed by E-PAL, check the chat*, look there before gifting them again, as they may have received it.

You need at least as many of the gift as there are people.

### Change how loud someone is
1. In a lobby, click someone who is on mic to open their profile.
2. Move the **Volume** slider: from silent (0%) to twice as loud (200%). **Reset** puts it back to 100%.

100% is the volume set in E-PAL, so above 100% only helps while E-PAL's own volume isn't at its maximum.

### eMeow auto-draw
1. Open eMeow (the Lucky Draw window) and tick **Auto** next to the free draws or the ev draws.
2. Press that draw button yourself. That's the first draw, and the rest follow.
3. Untick the box to stop.

Ticking the box alone doesn't draw anything. **Auto on the ev draws spends your ev** until you stop it or the draws or ev run out. Keep the Lucky Draw window open meanwhile.

### Ignore someone
Use whichever is easiest:

| Where | How |
|---|---|
| Anywhere on E-PAL | Click the extension's button, then **Ignore someone**, then their picture |
| In a lobby | Open their profile and click **Ignore** |
| Anywhere, faster | Hold **Alt** and click their picture |

A message with **Undo** appears for a few seconds. Press **Esc** or **Cancel** if you change your mind while picking.

### Stop ignoring someone
- Click the extension's button and press **Stop ignoring** next to their name, or
- open their profile in a lobby and click **Stop ignoring**, or
- press **Alt+Shift+I** on E-PAL to open your list.

## Good to know

- **Ignoring isn't blocking.** People you ignore can still message you, see you and join your lobbies. Use E-PAL's own block or report for that.
- E-PAL's own counters, such as unread messages, may still include people you ignore.
- When an ignored person joins the mic, you may hear a fraction of a second before they are muted.
- People without a profile picture are recognised by name only, so someone with exactly the same name can be hidden as well.
- Your DM list can have empty space at the very end when you ignore people in it.
- Your ignore list stays in this browser and is not synced to others.

## Privacy

- Your settings and ignore list are saved in your browser only.
- Nothing is collected, and nothing is sent to anyone but E-PAL. To show people, their pictures are loaded from where E-PAL keeps them. To gift a lobby, the extension asks E-PAL for the lobby's member list and uses E-PAL's own gift windows.
- It only runs on `epal.gg`, and its only other permission is `storage`, for your settings.

See the [privacy policy](PRIVACY.md) for the details.

## If something doesn't work

| Problem | Try this |
|---|---|
| Nothing happens on E-PAL | Refresh the page. Needed after every install or update. |
| "Open E-PAL in this tab first" | Switch to your E-PAL tab, refresh it, and click the button again. |
| A feature is missing | Check its switch behind the extension's button. |
| No **All in lobby** | Be in a lobby and choose the **Backpack** tab. |
| Someone you ignored still shows | Check that they're in your list with the right name. A wrong one corrects itself once they're on mic or in the lobby's member list. |
| Auto-draw says it is paused | Something covers the draw button. Close it and drawing goes on. |

E-PAL changes its site now and then, which can break a feature until the extension is updated.

Still stuck, found a bug or have an idea? Tell us in the [Rooftop Garden Discord](https://discord.gg/8E28UjY7Te).

## Contributing

Testing, bug reports, ideas and code are all welcome. See [how to contribute](CONTRIBUTING.md).

## Build

`python3 build.py` makes the packages for Chrome and Firefox in `dist/`. Both have the same code. The same code always gives the same files, and their checksums are in `dist/SHA256SUMS.txt`.
