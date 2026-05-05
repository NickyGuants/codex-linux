import os from "node:os";
import path from "node:path";

export type AppDirs = {
  config: string;
  state: string;
  cache: string;
  data: string;
};

const appName = "codex-linux-desktop";

export function getAppDirs(): AppDirs {
  const home = os.homedir();
  return {
    config: path.join(process.env.XDG_CONFIG_HOME ?? path.join(home, ".config"), appName),
    state: path.join(process.env.XDG_STATE_HOME ?? path.join(home, ".local", "state"), appName),
    cache: path.join(process.env.XDG_CACHE_HOME ?? path.join(home, ".cache"), appName),
    data: path.join(process.env.XDG_DATA_HOME ?? path.join(home, ".local", "share"), appName)
  };
}
