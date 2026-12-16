# AI access

Antler has a [Model Context Protocol](https://modelcontextprotocol.io) (MCP) server, so an AI assistant can use it: search the sites, download into datasets, read and edit tags, check and fix datasets, upscale, crop, clean, cut comic pages and take stills from video. It is off until you switch it on.

## Connecting

1. In Antler, open **Settings > AI access** and switch on **Let AI assistants use Antler**.
2. Under **The assistant runs on**, choose this computer, or the address another computer on your network should use.
3. Press **Copy Claude Code command** and paste it in a terminal on the assistant's computer. For other clients, **Copy as JSON** gives an `mcpServers` entry.
4. Start a new session in the assistant and ask it something like "use Antler to check my datasets".

Antler has to be open. If another computer can't connect, allow Antler through the firewall for private networks.

The assistant reads its own manual through the connection: short instructions on connecting, a guide by topic (`antler_guide`, also offered as MCP resources), and a description of every tool. The guide's text is in [src/main/mcp/guide](../src/main/mcp/guide).

## What protects it

- Only this computer and private network addresses get in, or only this computer if you choose so. Don't forward the port on your router.
- Every request needs the token in what you copied. **New token** disconnects everyone who has the old one.
- Requests from web pages on other sites are refused.
- Files: only your dataset libraries and the folders you add in the same section.
- The assistant can't read or change logins, keys and settings, sign in to sites, install updates, or delete files. Replaced and removed files go to `bak/`.
- Pictures are only sent if you allow it. Tags, captions and file names always are, as that is what the assistant works with; they go to the assistant's provider.
- **Recent activity** lists every call. Jobs also show under Processes, and can be stopped.

The connection is plain HTTP. Someone able to listen in on your network could read the token, so use it on networks you trust, or choose **This computer only**.

## For developers

```
src/main/mcp/
├── McpService.js   settings, the tools' context, the activity list
├── server.js       the protocol over HTTP (2026-07-28, and 2024-11-05 to 2025-11-25)
├── network.js      who may connect; tokens
├── handlers.js     the IPC channels tools may use
├── files.js        the folders tools may use
├── jobs.js         long work
├── posts.js        posts seen in searches, so tools can name them by id
├── schema.js       tool arguments: description and checking
├── tools/          the tools, by kind of work
└── guide/          what the assistant reads
```

Tools call the same IPC handlers the window uses, through `context.call(channel, ...)`, so behaviour and checks are the same in both. A channel has to be in `ALLOWED` in `handlers.js`; leave out anything that touches logins or settings, deletes, or opens a dialog.

To add a tool, put it in a file in `tools/`: name, description, `input` from `schema.js`, `effect`, and `run(args, context)`. Pass every path through `context.files`. Use `context.jobs.start` if it can take more than a few seconds. Then mention it in the guide; a test checks that every tool is.
