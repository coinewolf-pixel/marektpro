import { Buffer } from "buffer";

/** Загружается первым: код кассы написан для Node и ждёт Buffer и process. */
Object.assign(globalThis, {
  Buffer,
  process: { platform: "android", env: {}, resourcesPath: "/res", cwd: () => "/" },
});
