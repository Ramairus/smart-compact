# Organizations

Where an organization manages Claude Code (Team and Enterprise machines with managed settings), Claude Code's built-in security plugin skips the hooks of every plugin a person installs themselves. smart-compact needs two of them: `skill.prompt` (skill grants) and `session.compact` (adding the "Always keep" rules and Claude's brief to every compaction). Installed the usual way on such a machine, the plugin loads but does not work as described, and it is not supported there.

The plugin works in full once the organization enables it itself, **from a local folder**. This was tested on Windows with Claude Code 2.1.332 (December 2026).

## Setup

You need administrator rights on the machine.

1. **Put the plugin in a local folder** that every user of the machine can read:

   ```
   git clone https://github.com/Ramairus/smart-compact.git
   ```

2. **Create the managed settings file**, with the folder's full path:

   | System | File |
   | --- | --- |
   | Windows | `C:\Program Files\ClaudeCode\managed-settings.json` |
   | macOS | `/Library/Application Support/ClaudeCode/managed-settings.json` |
   | Linux, WSL | `/etc/claude-code/managed-settings.json` |

   ```json
   {
     "extraKnownMarketplaces": {
       "smart-compact": {
         "source": { "source": "directory", "path": "C:\\path\\to\\smart-compact" }
       }
     },
     "enabledPlugins": { "smart-compact@smart-compact": true }
   }
   ```

3. **If your organization also sets Claude Code settings in the claude.ai console**, add `"managedSourcesBehavior": "merge"` there. Claude Code's documentation says that otherwise only the first managed source applies, and the local file is ignored.

4. **Restart Claude Code.**

## Check that it worked

Start a session with a debug log:

```
claude --debug-file debug.log
```

and look for the line `hooks module smart-compact@smart-compact loaded`. It should say `tier prepend`. If it says `tier user`, the plugin is not treated as the organization's and its hooks are skipped; the log then also has lines such as `skill.prompt bypassed by cc-plugin-sec-default`.

## What to know

- **The folder is what runs.** Claude Code reads the plugin in place, so the version is whatever the folder holds. Update it with `git pull` in that folder; `claude plugin update` does nothing for it.
- **A GitHub source does not work.** With `"source": { "source": "github", "repo": "Ramairus/smart-compact" }` in the same file, Claude Code installs the plugin for everyone but still loads it at `tier user`, and the hooks are skipped. Its log says a copy from a remote source is not yet treated as the organization's.
- **Everyone on the machine gets the plugin.** `enabledPlugins` in managed settings installs and enables it; there is no way to trust it and leave installing to each user.
- **Other ways to deliver the file** (MDM, or the same keys in the claude.ai console) were not tested.

## Without the setup

The plugin's tools still load, but Claude Code skips the two hooks: a skill's grant line is not read by the plugin, and autocompact, idle compaction, a typed `/compact` and the compaction the `compact` tool brings inside a turn are summarized without the rules and Claude's brief. The first time the plugin finds managed settings it says so once and points here.
