// Disable Zod v4's runtime `new Function("")` probe before any contract schema initializes.
// Strict CSPs report the caught probe as a `securitypolicyviolation` (`blockedURI: "eval"`).
const globalWithZod = globalThis as typeof globalThis & {
  __zod_globalConfig?: { jitless?: boolean };
};
globalWithZod.__zod_globalConfig = {
  ...globalWithZod.__zod_globalConfig,
  jitless: true,
};
