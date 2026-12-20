import { rm } from "node:fs/promises";
import { $ } from "bun";

const supportedTargets = [
  "linux-x64",
  "darwin-arm64",
] as const;

await $`bun install --frozen-lockfile --os=linux --os=darwin --cpu=x64 --cpu=arm64`;
await rm("./build", { recursive: true, force: true });

for (const target of supportedTargets) {
  const outfileDirectory = `./build/${target}`;
  const zipfile = `./build/asomnapisy-${target}.zip`;

  await Bun.build({
    entrypoints: ["./src/main.ts"],
    plugins: [{
      name: "opentui-native-target",
      setup(build): void {
        build.onResolve({ filter: /^@opentui\/core-/ }, ({ path }) =>
          path === `@opentui/core-${target}` ? undefined : { path, external: true },
        );
      },
    }],
    compile: {
      target: `bun-${target}`,
      outfile: `${outfileDirectory}/asomnapisy`,
    },
  });

  await $`zip -j ${zipfile} ${outfileDirectory}/*`;
}
