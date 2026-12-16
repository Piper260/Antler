# Troubleshooting

| What you see | What it means |
| --- | --- |
| Can't connect, or the connection drops | Antler is closed, AI access is off, or the computer is asleep. The user opens Antler; Settings > AI access shows whether it is on |
| 401, wrong token | The user made a new token. They copy the connection again from Settings > AI access |
| 403 | You come from outside the local network, or AI access is set to this computer only |
| Works on that computer but not from another | Usually the firewall. The user allows Antler for private networks, and uses the address shown in Settings |
| `... is outside the folders Antler shares` | Only libraries and folders added in Settings > AI access are open |
| `No dataset "..."` | Check `dataset_list`. Names are in lower case, with spaces |
| A search finds nothing | Wrong name: `find_names`. Or filters that exclude everything |
| `Post ... is not known yet` | Antler was restarted, or the post came from no search. Search again |
| A post has `downloadable: false` | The site hides its file; on e621 an account in Settings helps |
| `rate limited` | Wait a minute, then go on |
| `The Hydra tagger is not installed` | `antler_status` lists model packs; `models_download`, after asking |
| `Can't reach Ollama` | Ollama isn't running on the user's computer, or its address in Settings is wrong |
| ComfyUI `not ready` | The server is off, or lacks nodes or models that the message names |
| X: not signed in | The user signs in to X in Antler's Settings |
| `... is still running and has to finish first` | One job of a kind at a time: wait, or `job_cancel` |
| `Looking at pictures is switched off` | The user's choice. Work without, or ask |
| An answer ends with `[Cut here` | Ask for less: a smaller `limit`, or no tags |
| `This needs Antler's window to be open` | The window is closed while the app still runs (macOS) |

`antler_problems` shows the latest warnings and errors from Antler's log, often with the reason behind a vague message. When something fails twice the same way, stop, and tell the user what you tried and what it said.
