# Bulk title-prefix wizard fixes

- Provider identity is now derived separately from the local logging platform/route ID.
- ChatGPT, Gemini, and Grok DOM conversation links are recognized using the provider identity, even when a custom `sideRoutes` rule assigns a route ID for local storage.
- API fetcher compatibility is checked against the provider identity, not the custom route ID.
- Discovery waits for the asynchronous custom-route lookup before returning the local platform identity, preventing a race when the Sync window opens quickly.
- API-discovered candidates retain the local route ID so preview/apply matches the same IndexedDB conversation keys used by normal logging.
- DOM discovery requests omit date fields entirely; date ranges apply only to API last-activity filtering.
- Empty DOM results now explain that no recognizable conversation links were found and suggest enabling simulated scrolling.
- Prefixing prepends the supplied prefix to the full existing local title, including titles that already have a prefix.

All JavaScript files in the extension passed `node --check`.
- The title-prefix preview now treats the selected bag/route as the scope and scans its actual IndexedDB conversation rows by platform + conversationId. It no longer relies solely on the byConv index to decide whether a discovered chat exists.
- Matched preview rows carry their IndexedDB record ID, and apply updates that exact row. This allows a chat row with a stale/inconsistent convKey to be found and updated safely while retaining the expected-title conflict check.
- The preview labels unmatched chats as "Not in selected bag" and reports how many local chat rows exist in the selected bag.
