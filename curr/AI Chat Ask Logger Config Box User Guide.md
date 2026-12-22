# AI Chat Ask Logger: Config Box User Guide

For version 0.3.8 · December 21, 2026

## What the config box does

The config box holds your **site rules**. A rule tells the extension what extra things to do on a particular website. You can use it to:

- record messages on a site that needs extra help
- recognize that site’s Send button
- ignore typing in certain parts of a page
- record link clicks, file downloads and drag-and-drop

The extension already tries to record what you send with Enter or a Send button, even without a rule. The same box also sets how the Explorer groups your chats.

## Opening the config box

The config box belongs to a sidebar item in the Explorer. You create the item, then give it settings.

1. Open the Explorer.
2. Right-click the left sidebar and choose the menu entry that adds an item. Type a name, such as Claude.
3. Right-click the new item and choose the menu entry that opens its config. The box shows the item’s name, a read-only **Platform ID** you can copy, and a large text area.
4. Type your settings, one per line.
5. Save the box. The close button leaves without saving.
6. Refresh any open website tab so the rule is read again.

Config works only on items you created. Built-in items such as All chats, ChatGPT, Gemini, Grok, favorites and the recycle bin have none.

An example for Claude:

```
onMsg:https://claude.ai/
addlog:downloadfile link-click
```

## Settings

| Line | What it does | Required |
| --- | --- | --- |
| `onMsg:` | Chooses the pages the rule applies to | Yes |
| `addlog:` | Turns on extra event records | No |
| `bldiv:` | Skips chosen page areas | No |
| `sendbtnidentitydiv_kw_and:` | Identifies an unusual Send button | No |

### onMsg: which pages

Write the start of the web address, with no spaces. The rule applies to every page whose address begins with it.

```
onMsg:https://claude.ai/
```

Copy the address exactly from your browser, including `https://` and any `www.`. If two rules match the same page, only the first one in the list is used.

### addlog: extra events

List one or more of these, separated by spaces or commas. Anything you leave out is not recorded.

| Word | Records |
| --- | --- |
| `downloadfile` | A click on a download link (saved as DOWNLOADFILE) |
| `link-click` | A click on any link (saved as LINK\_CLICK) |
| `dragdrop` | Files or content dropped onto the page (saved as DRAGDROP) |

Some sites start downloads from a button instead of a link. Those downloads may not be recorded.

### bldiv: areas to skip

Use this to stop the rule from recording Enter presses in, for example, a search panel. Separate several entries with commas.

| Form | Matches |
| --- | --- |
| `div.search` | A surrounding box whose class name contains “search” |
| `div#sidebar` | A surrounding box whose ID contains “sidebar” |
| `nav` | A surrounding element whose type name contains “nav” |

```
bldiv:div.search, div#sidebar
```

This affects only the rule’s Enter-key recording. It does not stop Send button clicks or the extension’s standard recording.

### sendbtnidentitydiv\_kw\_and: unusual Send buttons

Use this when clicking Send records nothing. Give words that all appear in the class name of a box around the button, separated by spaces.

```
sendbtnidentitydiv_kw_and:composer send
```

All words on one line must match the same box. Add more lines to give alternatives. Finding class names means using your browser’s Inspect tool, so you may want technical help.

## Explorer-only settings

These lines change how the Explorer lists chats and actions. The website extension ignores them.

| Line | What it does |
| --- | --- |
| `platfilter:` | Adds every chat whose platform name equals the text, for example `platfilter:chatgpt` |
| `chatidfilter:` | Adds chats by number: single numbers or ranges separated by commas, for example `chatidfilter:12, 40-55` |
| `action_node_format:` | Sets how each entry in the actions list is written. Placeholders: `$action`, `$timestamp`, `$itemtext`, `$convtitle`, `$convurl`. `\n` makes a line break |

An item shows a chat when any of its lines matches. Chats recorded by the item’s own `onMsg:` rule are included automatically.

## Working with sidebar items

- **Open an item.** Click it to list only its chats.
- **Hide checkbox.** The box beside each item hides its chats from search results and from next/previous navigation across all chats.
- **Names in lists.** A chat’s Site column and item labels show the names of the items that contain it, in square brackets.
- **Rename.** Right-click the item and choose the rename entry.
- **Delete.** Right-click the item and choose the delete entry. It happens at once, with no confirmation, and it removes the rule from the website extension too. Your chats stay.
- **Back up.** The export button saves your items and settings to a file named ai-chat-logger-side-pane.json. The import button replaces all current items with the file’s items after you confirm. Chats and built-in items are not touched.

## Troubleshooting

| Problem | What to try |
| --- | --- |
| A new rule does nothing | Save it, then refresh the tab |
| The rule never applies | Check that the `onMsg:` address matches the start of the page address |
| Downloads are missing | Check for `addlog:downloadfile`; button downloads may not be caught |
| One message appears twice | A rule can record a message that standard recording also caught |
| Entries end in “logask enter” or “op click path” | These labels show that a rule recorded the message |
| A sidebar item shows no chats | Add a platfilter: or chatidfilter: line, or record chats with an onMsg: rule |
| The config entry is missing from the right-click menu | Right-click an item you created; built-in items have no config |

## Privacy

Records can include your message text, attached file names and full link addresses. Some links contain private access codes, so check records before sharing them.




Within each kind of line it’s OR, and between the base lines and the name pattern it’s AND. This describes my modified `explorer3.js`.

Lines in the boxHow they combineSeveral `platfilter:` linesOR. A chat has only one platform, so AND would never match.Several `chatidfilter:` linesOR. Ranges inside one line, such as `12, 40-55`, are also OR.`platfilter:` with `chatidfilter:`OR. A chat matches if either one hits.Several `chatnamepattfilter:` linesOR between lines, AND between the space-separated tokens on one line.Base lines with `chatnamepattfilter:`AND. The chat must match a `platfilter:` or `chatidfilter:` line, and also match a pattern line.`chatnamepattfilter:` aloneIt selects from all chats.

The base lines also include the chats recorded under the item’s own `onMsg:` rule. Those count as a base match without needing any line. A box with only `chatnamepattfilter:` lines ignores that, so recorded chats that don’t match the pattern aren’t shown.

A few examples:



```
`platfilter:chatgpt
chatidfilter:40-55
chatnamepattfilter:fpga dma
chatnamepattfilter:userscript`


```


----------FAQ---------:



is the bldiv 's param format is selector 's format ?

just now10:06 PM

**### Claude responded: No.

I’ll re-read the `bldiv` parsing in `content.js` to be exact.

Ran a command

No. `bldiv` isn’t a CSS selector. It looks like one, but `content.js` matches it with plain text tests, not with `querySelector` or `matches`.

**What each form really does**

- **`div.search`:** the page element must be a `div` whose class text contains `search` anywhere, so `searchbox` and `my-search-bar` also match. The test is case-insensitive.

- **`div#sidebar` (or `div.id:sidebar`):** the same idea, but against the `div`’s `id`. `div.id:` is checked before `div.`, which is why the longer form works.

- **A bare word such as `nav`:** it matches any ancestor whose tag name contains that text. Bare `a` would match `aside`, `article`, `nav` and more. A short word is therefore risky, and `div` alone matches every div.

**What isn’t supported**

- Compound or chained selectors like `.a.b`, `div > p` and `div .child`.

- Attribute selectors like `[data-x]`.

- Any tag other than `div` in the class and id forms. `section.search` is treated as a tag-name word and won’t work.

**How the matching works**

- It checks the ancestors of the composer, starting from its parent. It never checks the composer element itself, so a class on the textbox element can’t be used.

- If any term matches any ancestor, the Enter press isn’t recorded. Several terms in a box are OR’d, so one hit is enough.

- As I said earlier, it applies only to the Enter path. Send-button clicks ignore it, and the `wldiv` code is commented out, so it does nothing.

If you need real selector matching such as `.a.b` or attributes, I can change `ancestorTermMatches` to use `el.closest(selector)` for terms that start with a marker like `css:`. The existing three forms would stay as they are.

just now10:07 PMjust now10:07 PM

**### You said: how about the 'sendbtnidentitydiv_kw_and' ?

how about the 'sendbtnidentitydiv_kw_and' ?

just now10:07 PM

**### Claude responded: It isn't a selector either, and it works differently from bldiv.

Ran a command

It isn’t a selector either, and it works differently from `bldiv`.

**Format**

- Each line is `sendbtnidentitydiv_kw_and:` followed by keywords separated by spaces. The directive name is case-insensitive, and the keywords are lowercased.

- Keywords within one line are AND’d. Several lines are OR’d, so one complete line matching is enough.

**How a click is tested**

- It’s checked only on the click path. The click needs to look like a send but not already be recognized as one by the built-in check (`!isSend`), and then this test is tried as a fallback.

- It walks the whole event path (`composedPath()`), which includes the clicked element itself and every ancestor, and looks only at elements that are `div`s. A `button` or `span` is never tested, only a `div` around it.

- For each `div`, it lowercases the full `className` string. Every keyword on the line must appear as a substring of that string. `send` matches `sendbtn` and `my-send-wrapper`.

- Keywords can match different class names on the same `div`. `composer send` matches `class="x-composer foo-send"`. They can’t match classes spread across different `div`s, because the AND is evaluated per element.

**What it can’t do**

- It can’t match `id`, tag names, attributes, or any non-`div` element.

- It can’t test for exact class names, only substrings.

- A very short keyword like `s` will match nearly every `div` and make every click look like a send.

**Live editing**

Unlike `onMsg:`, editing this line on a page that already matched a rule takes effect without a reload. The page re-parses the rules whenever `sideRoutes` changes in storage.

just now10:07 PMjust now10:07 PM



