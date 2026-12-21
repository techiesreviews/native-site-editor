# ADR 0004: The owner's own agents hold a machine grant that only a revoke ends

- Status: accepted 2026-12-10 (TOOLS-587, under TOOLS-583).
- Decides: how the fleet's agents keep a connection to the editor without Lex signing in every eight hours.
- Keeps: every agent's tools go through the owner's open editor tab; the Worker holds no GitHub token for an agent (CONTEXT.md, Agent connection).

## Context

An agent connection lasts at most the eight-hour sign-in it was made in. The fleet's agents work unattended, so each
sign-out or expiry stopped them until Lex reconnected by hand. They need a connection that outlives sign-ins, that
Lex can still end at once, and that reaches only the site's repository.

## Decision

1. **A machine grant is minted with a Worker secret, `MACHINE_GRANT_MINT_KEY`,** at `POST /api/agent/machine-grant`,
   compared in constant time before anything else the route does. Unset or under 32 characters, the route does not
   exist (404). The grant belongs to `OWNER_GITHUB`, and works, lists and revokes only while that account is the
   owner.
2. **It is pinned to one repository and branch** and stored only as the SHA-256 of its token, twice: in its own
   Durable Object (`machine-grant:<id>`), which alone lets a request in, and in one index the editor lists and
   revokes from, which also holds the cap of 20. A mint writes the record first and removes it when the index
   refuses; a revoke deletes the records first. So an unknown token never reads the shared index, and no grant works
   that the editor cannot list. The token is shown once.
3. **No sign-in or clock ends it.** It ends when the owner revokes it in the editor's existing agent connections:
   by its id, or with Disconnect MCP for its site and branch. The next call gets 401 with the plain reason, and its
   agents leave the live room.
4. **It carries no GitHub token.** Its tools reach the owner's open tab for that workspace, which does the GitHub work
   under its own sign-in. Without such a tab, tools answer that the editor isn't open, as for any connection. The
   owner's tab turns its agent link on by itself for a site and branch with a machine grant, without the agents-on
   choice: the grant is that choice, made once by the owner.

## Consequences

- The mint key's holder names the repository; nothing checks it with GitHub at mint time. Reach stays limited because
  the relay is named by the workspace and the owner's tab authorized that repository itself.
- No new screen: the agent menu lists a machine grant with the other connections, shown as connected once an agent
  has used it. The auto-revoke of unused tokens never touches it, because it only revokes tokens.
- Pausing agents pauses minting and every machine grant with the rest.
- Disconnect MCP ends the site's machine grants too, as the card asks of the existing control. Reconnecting the fleet
  then needs a new mint.
- The owner's `/api/session` marks the owner (no read of the grants). The owner's tab with agents off mounts its
  agent menu and reads the agent connections once per load or site change, to find the grant for its branch, so a
  grant minted after the tab opened links up on the next load or site change. The cost: every owner tab with agents
  off loads the agent menu and makes that read, even with no machine grant at all. Another account's session is not
  marked, so its tabs keep making no agent requests at startup.
- A former owner's grants stay stored but work for no one, and take none of the new owner's 20 places.
