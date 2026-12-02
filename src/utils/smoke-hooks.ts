// ─── Smoke-run hooks: on only in a development or test extension host ───────
// scripts/smoke starts VS Code with this checkout as the extension under
// development and sets AAC_SMOKE_OUT. The hooks it uses (board messages, a
// stand-in gh) must never switch on in an installed extension, whatever the
// environment says, so activation records the extension mode here first.

let allowed = false;

/** Called once at activation: true unless the extension runs in production mode. */
export function allowSmokeHooks(on: boolean): void {
  allowed = on;
}

/** True only in a development/test extension host that a smoke run started. */
export function smokeHooksOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return allowed && !!env.AAC_SMOKE_OUT;
}
