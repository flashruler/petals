# Baseline

**Baseline checks:** none: greenfield.

The original app contains only `README.md`, `package.json`, and `.gitignore`. It has no tests.

## Runtime reproduction

Command: `pnpm dev`

Observed output:

```text
undefined
 ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL  Command "dev" not found
exit=254
```

The root `package.json` has no `dev` script, so the development server does not start. The browser reproduction and screenshot are recorded separately.
