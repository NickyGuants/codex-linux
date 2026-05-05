const authHosts = ["openai.com", "auth0.com", "chatgpt.com", "platform.openai.com"];
const helpHosts = ["developers.openai.com", "help.openai.com"];

export function isAllowedAuthUrl(value: string): boolean {
  return isAllowedHttpsHost(value, authHosts);
}

export function isAllowedExternalUrl(value: string): boolean {
  return isAllowedHttpsHost(value, [...authHosts, ...helpHosts]);
}

function isAllowedHttpsHost(value: string, hosts: string[]): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && hosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
  } catch {
    return false;
  }
}
