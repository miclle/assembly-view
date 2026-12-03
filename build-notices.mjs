import { copyFileSync } from "node:fs";
copyFileSync(new URL("./node_modules/three/LICENSE", import.meta.url),
             new URL("./dist/three-LICENSE.txt", import.meta.url));
