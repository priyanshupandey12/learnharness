# Mock interview

Mock interviews with Claude, in two forms:

- **Interview me** in a lesson's top bar: about 6 questions on that lesson only, including new versions of the questions you got wrong.
- **Mock interview** page in the sidebar: choose a role and topic (and optionally up to 5 lessons as background) for an 8-question interview.

Claude asks one question at a time, may ask one follow-up when an answer is vague or wrong, and gives no hints during the interview. Answer by typing or dictation. At the end you get a report: each answer rated strong, partial or missed, what a strong answer includes, and topics to revise. Download it as PDF (with the transcript) or Markdown. **End interview early** finishes with feedback on the questions so far.

Conversations are saved by the host's managed-agent service under this plugin's data directory; `interviews.json` keeps the list. Uses the strong model slot. Lesson data helpers are shared with the Revision notes plugin source.
