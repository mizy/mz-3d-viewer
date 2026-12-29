# MZ 3D Viewer development

For SDK integration, local model inspection and regression commands, see the [viewer skill](.agents/skills/mz-3d-viewer/SKILL.md).

- Start at `src/main.ts` and follow the feature entry point. Organize the six domains
  as domain / responsibility / implementation, following `docs/architecture.md`.
  Keep scene composition in `src/viewer/`, DOM wiring in `src/ui/`, and public SDK
  entries in `src/lib/`. `pnpm verify:architecture` checks domain placement and imports.
- Keep contracts explicit at the boundary. Use named input objects for more
  than four related inputs, concrete result types, and tagged success/error
  responses across workers. Document who owns transferred buffers, who can
  cancel work, and who disposes of the result. Validate external inputs at
  their entry point. Use strict TypeScript and avoid `any`.
- Prefer functions with explicit inputs and return values. Keep geometry,
  numerical calculations, and state derivation separate from DOM, WebGPU,
  workers, and persistence. Use classes or closures for resources that have
  a lifetime. Favor composition. Keep new functions within about 100
  executable lines and four levels of nesting, with searchable names and
  `@entry` for feature entry points.
- Render and update camera controls on demand. Coalesce changes in one frame
  and request another frame while motion is active. Keep expensive geometry
  work cancellable and off the main thread. Share derived buffers when the
  inputs are identical, invalidate them only when their inputs change, and
  release them at their owner's disposal boundary.
- Measure the changed path using representative files. Use `pnpm typecheck`,
  `pnpm build`, and the relevant browser checks from the README. For changes
  to rendering or input, check WebGPU and inspect console and network errors.
  For startup changes, also check the unavailable-adapter state. Check idle work and resource lifetime when
  changing scheduling or shared geometry.
- Before **every commit and push** the architecture fixtures and full source
  scan must pass. Run `pnpm hooks:install` after cloning if lifecycle scripts
  were disabled. The hooks check the staged snapshot and each outgoing ref tip.
  Never bypass the hooks with `--no-verify` or loosen budgets to make a change
  pass. Fix violations at the owning module. See the Git gate in
  `docs/architecture.md`. Check lifetime, cancellation, buffer reuse and
  on-demand rendering separately when affected.
- Every Git commit message must append a poem or ci related to the change after
  the title and necessary body, before generated-by and other commit trailers.
