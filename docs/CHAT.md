# Chat: who may do what

Messages are sent through the API (`POST /api/v1/messages`); sockets carry
receipts, typing, reactions, edits, presence and voice-note progress.

- Every socket event that reaches other people goes through
  `socketHandlers/guards.js`: `requireParticipant` (conversation) or
  `requireBookingParty` (booking). Both read the database on each event, so a
  removal or a suspension counts from the next event. Anything sent to a room
  goes to the room of the message's own conversation, never one the client names.
- Rooms: the app joins with `conversation:join` (`join_conversation` is the
  older name). Someone removed from a conversation leaves its room on every
  device at once (`leaveConversationRoom`).
- Location goes only through `tracking:*` (`tracking.handler.js`, technician only).
- Starting a conversation: staff with anyone; anyone else with staff, or with one
  person they have a booking with. Groups: staff only. A group's admins and staff
  may add or remove people; anyone may leave.
- Limits per person: 20 messages a minute, 10 new conversations an hour. The app
  keeps the draft when a message is refused.
- Unread counts change with one atomic update per message; marking read clears
  the count and tells every device the person has (`conversation:marked_read`).
- Offline only when a person's last socket closes.
- "Report …" in a two-person chat opens the report form with the person, the
  conversation and the booking filled in; the server checks they match (docs/REPORTS.md).

Tests: `backend/tests/chatSockets.test.js` uses two real socket clients plus a
third person outside the conversation, who must receive nothing and change nothing.
