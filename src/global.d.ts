// CSS module declarations
declare module '*.module.css';
declare module '*.module.scss';
declare module '*.module.sass';

// Image declarations
declare module '*.svg';
declare module '*.png';
declare module '*.jpg';
declare module '*.jpeg';
declare module '*.gif';
declare module '*.webp';

interface ImportMetaEnv {
  readonly VITE_PROFILE_API_BASE_URL?: string;
  readonly VITE_VALIDATOR_HISTORY_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
