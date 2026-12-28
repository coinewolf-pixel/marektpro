/* Minimal React / Next typings for apps/cloud without extra packages. */

declare namespace React {
  type Key = string | number;
  type ReactNode = ReactElement | string | number | boolean | null | undefined | ReactNode[];
  interface ReactElement {
    type: unknown;
    props: unknown;
    key: Key | null;
  }
  type FC<P = object> = (props: P) => ReactElement | null;
  type ComponentType<P = object> = FC<P>;
  interface FormEvent<T = HTMLFormElement> {
    preventDefault(): void;
    currentTarget: T;
    target: EventTarget;
  }
  interface ChangeEvent<T = HTMLInputElement> {
    target: T;
    currentTarget: T;
  }
  interface KeyboardEvent<T = HTMLInputElement> {
    key: string;
    preventDefault(): void;
    currentTarget: T;
    target: EventTarget;
  }
  interface MouseEvent<T = HTMLElement> {
    preventDefault(): void;
    currentTarget: T;
  }
  interface RefObject<T> {
    current: T;
  }
  interface Context<T> {
    Provider: (props: { value: T; children?: ReactNode }) => ReactElement | null;
  }
  function useState<S>(initial: S | (() => S)): [S, (value: S | ((prev: S) => S)) => void];
  function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  function Suspense(props: { fallback?: ReactNode; children?: ReactNode }): ReactElement | null;
  function useMemo<T>(factory: () => T, deps: readonly unknown[]): T;
  function useCallback<T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]): T;
  function useRef<T>(initial: T): RefObject<T>;
  function useRef<T>(initial: T | null): RefObject<T | null>;
  function useContext<T>(ctx: Context<T>): T;
  function createContext<T>(value: T): Context<T>;
  const Fragment: unique symbol;
}

declare module "react" {
  export = React;
  export as namespace React;
  export type ReactNode = React.ReactNode;
  export type FC<P = object> = React.FC<P>;
  export type FormEvent<T = HTMLFormElement> = React.FormEvent<T>;
  export type ChangeEvent<T = HTMLInputElement> = React.ChangeEvent<T>;
  export type KeyboardEvent<T = HTMLInputElement> = React.KeyboardEvent<T>;
  export function useState<S>(initial: S | (() => S)): [S, (value: S | ((prev: S) => S)) => void];
  export function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  export function useMemo<T>(factory: () => T, deps: readonly unknown[]): T;
  export function useCallback<T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]): T;
  export function useRef<T>(initial: T): React.RefObject<T>;
  export function useRef<T>(initial: T | null): React.RefObject<T | null>;
  export function useContext<T>(ctx: React.Context<T>): T;
  export function createContext<T>(value: T): React.Context<T>;
}

declare module "react-dom" {
  const ReactDOM: unknown;
  export default ReactDOM;
}

declare module "react/jsx-runtime" {
  export namespace JSX {
    interface Element extends React.ReactElement {}
    interface IntrinsicElements {
      [elemName: string]: any;
    }
    interface ElementChildrenAttribute {
      children: unknown;
    }
  }
  export function jsx(type: unknown, props: unknown, key?: unknown): React.ReactElement;
  export function jsxs(type: unknown, props: unknown, key?: unknown): React.ReactElement;
  export const Fragment: unknown;
}

declare namespace JSX {
  interface Element extends React.ReactElement {}
  interface IntrinsicElements {
    [elemName: string]: any;
  }
  interface ElementChildrenAttribute {
    children: unknown;
  }
}

interface HTMLInputElement {
  value: string;
  checked: boolean;
  files: FileList | null;
}
interface HTMLSelectElement {
  value: string;
}
interface HTMLFormElement {}
interface HTMLElement {}
interface FileList {
  [index: number]: File;
  length: number;
}
interface File {
  name: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}
interface EventTarget {}
interface KeyboardEvent {
  key: string;
  preventDefault(): void;
}

declare module "next/link" {
  const Link: (props: { href: string; children?: React.ReactNode; className?: string; [key: string]: unknown }) => React.ReactElement | null;
  export default Link;
}

declare module "next/navigation" {
  export function redirect(url: string): never;
  export function useRouter(): { push(url: string): void; refresh(): void; replace(url: string): void };
  export function usePathname(): string;
  export function useParams<T extends Record<string, string>>(): T;
}

declare module "next/headers" {
  export function cookies(): Promise<{
    get(name: string): { value: string } | undefined;
    set(name: string, value: string, options?: Record<string, unknown>): void;
    delete(name: string): void;
  }>;
}

declare module "next/server" {
  export class NextRequest extends Request {
    cookies: { get(name: string): { value: string } | undefined };
    nextUrl: URL;
  }
  export class NextResponse extends Response {
    static json(body: unknown, init?: ResponseInit): NextResponse;
    static redirect(url: string | URL, init?: number | ResponseInit): NextResponse;
    static next(): NextResponse;
    cookies: {
      set(name: string, value: string, options?: Record<string, unknown>): void;
      delete(name: string): void;
    };
  }
}
