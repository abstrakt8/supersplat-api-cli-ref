# SuperSplat CLI

Upload Gaussian splat scenes from the terminal using the SuperSplat API.

Create an API key from your [PlayCanvas account page](https://playcanvas.com/account).
For more API-key details, see the [PlayCanvas API manual](https://developer.playcanvas.com/user-manual/api/).

```bash
SUPERSPLAT_API_KEY=... supersplat upload garden-scan.ply
```

The uploader creates a resumable upload session, sends each file part to the signed URLs returned by the API, completes the upload, fetches the created splat, and prints the edit URL users should open next. When `--title` is omitted, the CLI derives the title from the input filename without its extension.

## Install

```bash
npm link
```

## Usage

```bash
supersplat upload <file> [options]
```

Examples:

```bash
supersplat upload garden-scan.ply
supersplat upload scan.sog --title "Garden scan"
supersplat upload scene.zip --format ssog
```

Options:

```text
--api-key <key>            API key. Defaults to the SUPERSPLAT_API_KEY environment variable.
--base-url <url>           API base URL. Defaults to https://playcanvas.com/api/supersplat.
--title <title>            Scene title. Defaults to the input filename without extension.
--description <text>       Scene description.
--format <format>          ply, sog, ssog, or lcc.
--concurrency <count>      Parallel part uploads. Defaults to 4.
--fresh                    Ignore saved resume state and start a new upload.
--json                     Print only machine-readable JSON.
--no-progress              Disable the progress bar.
--insecure                 Allow custom HTTPS certificates.
```

## Resume Behavior

Interrupted uploads are saved under `~/.cache/supersplat/uploads`. Set `SUPERSPLAT_CACHE_DIR` to override that location. Running the same command again resumes the upload when the local file, API URL, title, description, and source format match. Use `--fresh` to ignore saved state.

## Supported Inputs

The CLI infers formats from these filenames:

```text
.ply       -> ply
.sog       -> sog
.lcc       -> lcc
.ssog.zip  -> ssog
.lcc.zip   -> lcc
```

For plain `.zip` files, pass `--format ssog` or `--format lcc`.
