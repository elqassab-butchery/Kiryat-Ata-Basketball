/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * Absolute base URL of the API, e.g. https://kiryat-ata-api.onrender.com
   *
   * Left empty in development so requests stay relative and Vite's proxy
   * forwards them to localhost:4000. In production the frontend and backend
   * live on different hosts, so this must be set.
   */
  readonly VITE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
