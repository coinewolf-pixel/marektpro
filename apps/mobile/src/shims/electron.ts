import { native, nativeInfo } from "../native";

type Handler = (event: unknown, ...args: never[]) => unknown;
type Listener = (event: unknown, ...args: unknown[]) => void;

/** На телефоне «главный процесс» и экран живут на одной странице. Проверки ролей те же: они стоят в обработчиках. */
const handlers = new Map<string, Handler>();
const listeners = new Map<string, Set<Listener>>();

export const ipcMain = {
  handle: (name: string, handler: Handler) => void handlers.set(name, handler),
};

export const ipcRenderer = {
  async invoke(name: string, ...args: unknown[]): Promise<unknown> {
    const handler = handlers.get(name);
    if (!handler) throw new Error(`No handler registered for '${name}'`);
    // копии, как между процессами: экран не может поправить данные кассы по ссылке
    return structuredClone(await handler({}, ...(structuredClone(args) as never[])));
  },
  on(name: string, listener: Listener) {
    listeners.set(name, (listeners.get(name) ?? new Set()).add(listener));
  },
  removeListener(name: string, listener: Listener) {
    listeners.get(name)?.delete(listener);
  },
};

export const contextBridge = {
  exposeInMainWorld: (key: string, api: unknown) => void Object.assign(window, { [key]: api }),
};

const page = {
  webContents: {
    send: (name: string, ...args: unknown[]) => listeners.get(name)?.forEach((listener) => listener({}, ...args)),
  },
};

export class BrowserWindow {
  static getAllWindows() {
    return [page];
  }
}

export const app = {
  getVersion: () => nativeInfo().version,
  getPath: () => "/data",
  isPackaged: true,
};

export const shell = {
  openExternal: async (url: string) => native().openUrl(url),
};
