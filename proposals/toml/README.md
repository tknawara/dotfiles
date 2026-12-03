# A complete static TOML candidate for these dotfiles

[gripsack.toml](gripsack.toml) converts this repository's existing Gripsack
declarations into finite data. **The semantic comparison passes for the complete
workspace. No Rust configuration generator is needed for this snapshot.**

This is a migration proposal tracked by
[#1](https://github.com/tknawara/dotfiles/issues/1), prepared from dotfiles commit
[`8319bd8`](https://github.com/tknawara/dotfiles/tree/8319bd8576aeecf94bb0a87216f3c055d2625261).
The released Gripsack CLI still reads `gripsack.ts`; it does not support this TOML
format. The active TypeScript, `env.toml`, lockfile and config payloads are
unchanged. The next production work is
[Gripsack #463: static authoring and Deno retirement](https://github.com/gripsack-dev/gripsack/issues/463),
under the [draft frontend design](https://github.com/gripsack-dev/gripsack/pull/462).

## What the manifest looks like

The repeated TypeScript constructors become tables. For example, these are
actual sections of the candidate:

```toml
[package_defaults]
target = "linux"
layout = "relocatable"

[packages.ripgrep]
source = "github_release"
repo = "BurntSushi/ripgrep"
asset = "ripgrep-{version}-x86_64-unknown-linux-musl.tar.gz"
archive_root = "single_directory"
commands = { rg = "rg" }

[environments.cpp]
packages = ["cpp-toolchain"]
target = "linux"
env = { GRIP_ENV = "cpp" }
```

The `{version}` selectors above keep their existing locked source-selector
meaning. They are not a new general interpolation language. The existing
`gripsack.lock` still owns resolved versions and source pins; the conversion
does not resolve or update anything.

Named targets and requirements remove repeated constants. The only defaults
are the explicitly stated package target/layout. A finite `command_links` rule
expands the declared exports of a listed set of packages into the existing
direct symlinks. There are no authored loops, arbitrary merges, hidden imports,
automatic generators or evaluation-time host queries.

This is a compatibility-oriented prototype covering the whole current
workspace. It is larger than the minimal project example in the Gripsack RFC,
which illustrates a deliberately smaller proposed user model. Both use an
illustrative version zero, not a shared production schema or IR version. The
production design must select and document one admitted schema; it must not
infer a format by trying several incompatible interpretations.

## Preservation inventory

| Area | Preserved in this candidate |
|---|---|
| Package outputs | 31: 27 GitHub-release sources, three coherent Conda environments, one Git source. |
| Package command mappings | 45, including commands that are deliberately not exposed at home. |
| Process environment | `cpp`, with the same target, selected toolchain and `GRIP_ENV=cpp`. |
| Personal deployment | One `personal` profile with 50 file declarations after finite expansion. |
| File ownership | 45 symlinks, three tracked copies and two managed blocks. Tree declarations remain trees; this is a declaration count, not an installed-file count. |
| Direct command links | 28 artifact symlinks, preserving the existing fast direct path. |
| Explicit profile files | 22 declarations, including repository trees, selected TPM artifact paths, managed-block markers and the Windows destination. |
| Hooks | `conda-links` and `clangd-gcc15`, with exact shell bytes, interpreter, options and typed artifact bindings. |
| Settings | Environment name, `node_modules` capture exclusion and `keep_generations = 20`. |
| Existing source policy | GNU ABI/library declarations, archive roots, selector templates, Conda system requirements and version constraints. |

The TypeScript helpers currently perform fixed constructor expansion and combine
literal collections. Inspection found no authored Deno API, evaluation-time
filesystem/network access, dynamic import, time/randomness or probe use. That is
why this specific configuration can be represented as static data without a
general authoring language.

### Important details that would be easy to lose

**C++ is hidden from personal PATH, not from preparation.** The personal
`clangd-gcc15` hook refers to `cpp-toolchain`'s `g++` artifact. The personal
selection therefore still needs that toolchain. The TOML preserves this edge;
it does not omit the toolchain simply because `cppenv` is process scoped.

**The Bash interpreter is internal.** `cli-conda` declares `bash` so the hooks
can use its exact package command. It is not one of the home wrapper links.

**Direct links stay direct.** Existing release commands intentionally bypass
managed-launcher overhead. The conversion does not substitute a different
launcher/admission behavior as a side effect of changing syntax.

**Two shell effects remain.** [conda-links.bash](hooks/conda-links.bash) writes
nine command wrappers; [clangd-gcc15.bash](hooks/clangd-gcc15.bash) discovers the
toolchain's GCC include directory and writes the clangd configuration. Those
outputs are hook effects, not additional entries in the 50-file ownership
manifest. The candidate records the existing behavior faithfully; it does not
claim those writes have become managed file transactions.

The hook files contain the exact body strings emitted by the SDK, including the
absence of a terminal newline. Their interpreter, `-e`, `-u`, `-o pipefail`
options and artifact environment bindings are explicit in TOML. Parsing the
manifest does not execute either script. Removing Deno does not require removing
ordinary explicitly authorized runtime commands.

## Path and input contract

The caller explicitly selects **this repository root** as the workspace. The
manifest lives in `proposals/toml/` to avoid becoming an active entry point, but
its input/body/lock paths are workspace relative. No search from the process
working directory and no implicit change of root is proposed.

The hook `body_file` paths refer to their new files under `proposals/toml/hooks/`;
other file inputs refer to unchanged repository payloads. Artifact paths are
relative to the selected package. Destination `~/...` and the existing explicit
`/mnt/c/Users/tarek/...` path retain the current Gripsack destination/ownership
semantics. The Windows destination remains an explicit host assumption, not a
new platform claim.

The manifest header defines the finite expansion/default rules used in the
comparison. A production implementation must reject unknown fields, duplicate
names, missing references and conflicting exposures, bound resource use, and
preserve actual source locations. A TOML parser alone does not enforce those
semantic or filesystem rules.

## Executed comparison

The comparison used the actual Gripsack SDK at
[`c005e52` / core 0.63.0](https://github.com/gripsack-dev/gripsack/tree/c005e52ef26642fae8b5289609fffca5291b7ea7),
independently of this repository's older editor-only dependency declaration.
That SDK is the version embedded by the inspected core; no SDK upgrade was made
to these dotfiles.

1. Evaluate the original `gripsack.ts` through the SDK's real CLI/emitter under
   Node.js v24.22.3 with type transformation and a local import-map shim. The
   process had read-only filesystem permissions. Deno was not installed.
2. Parse the candidate with Python `tomllib`, then feed its finite declarations
   through an independent temporary bridge using the same actual SDK
   constructors and emitter.
3. Validate both emitted results against Gripsack's `schema/ir/v10.json`.
4. Compare all semantic fields, preserving array order and exact script bytes.
   Exclude only `span` and `line_map`, which are diagnostic provenance that moves
   from TypeScript locations to TOML/script locations.
5. Separately compare environment name, capture settings and generation limit
   against `env.toml`, and confirm the existing lock/payload files are unchanged.

**Result: exact equality for this fixture.** Both sides emit 35 outputs and the
same 50 personal file declarations. The normalized compact UTF-8 JSON is 22,005
bytes with SHA-256
`cbee66c8a8e13f7aa1abc522cf6ca3f14b3f764fbd77f36cbf75d456b1842f3b`.
This hash identifies the comparison result; it is not a production artifact
identity or proof certificate.

The temporary bridge was comparison tooling, not a new supported frontend. It
was not installed or added to ordinary `grip` execution. No package acquisition,
hook, deployed shell configuration, update, apply or machine mutation was run.

### What this establishes, and what remains

The result establishes that this snapshot's declared semantics fit a finite
TOML representation and that the exercised bridge reproduced the existing SDK
output. It does not establish a production Rust parser, arbitrary-input
correctness, Deno sandbox equivalence, Rust semantic admission, host-filesystem
confinement, installed payload validity, successful live apply or a latency
improvement.

Existing lock/definition/frontend fingerprints still need a deliberate migration
contract. Identical intended semantics do not automatically mean today's core
will accept the old lock for a new frontend. Preserve actual source pins and
artifact meanings through that transition instead of running a blanket update.
Likewise, diagnostic provenance must be implemented for the new files; it is not
covered by excluding provenance from this semantic comparison.

## Next production work: proofs first, then remove the evaluator

[Gripsack #463](https://github.com/gripsack-dev/gripsack/issues/463) tracks:

1. Fix the strict admitted data contract and compatibility policy, using this
   corpus alongside the simpler project/personal examples.
2. Implement the smallest pure production Rust normalization/lowering decisions;
   extract them through Aeneas and prove dependency, collision, identity and
   authority properties in Lean before host integration. Calibrate the claims
   with meaningful mutants.
3. Wire parsing, capture and source-aware diagnostics, then exercise real-binary
   migration, retained-state, drift/recovery and GC cases.
4. Retire Deno acquisition/pins, executable authoring, SDK embedding/evaluator
   caches and related editor/init/doctor/CI machinery once their replacement
   gates pass. Handle old saved plans explicitly and preserve required retained
   readers and recovery evidence.

The concrete comparison above is a useful migration regression witness. It is
not a substitute for those general proofs of shipped decisions.

For a future configuration that actually needs computation, an explicitly run
Rust generator can emit the same admitted static data. Automatically compiling
and executing a `build.rs`-style fallback during apply would restore executable
authoring and its toolchain/input/sandbox/cache obligations. This repository's
current configuration does not need that fallback.
