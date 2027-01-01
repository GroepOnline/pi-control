// An operator-owned allowlist, not a setting a project can expand.
export function documentRequest(url: string, hosts: string[]) {
  if (!URL.canParse(url)) return;
  const target = new URL(url);
  if (
    target.protocol !== "https:" ||
    target.port ||
    target.username ||
    target.password ||
    !hosts.includes(target.hostname) ||
    !/^[a-z0-9.-]+$/.test(target.hostname) ||
    /['\\\s\x00-\x1f]/.test(url + target.href)
  )
    return;
  return (
    "curl -q -gfsS --proto '=https' --max-time 20 --max-filesize 1048576 " +
    "-H 'Accept: text/markdown, text/plain;q=0.9' -w '\\n%{http_code} %{content_type}' -- '" +
    target.href +
    "'"
  );
}

export function previewDocument(response: string, limit: number) {
  const text = response.trimEnd();
  const end = text.lastIndexOf("\n");
  if (
    end < 0 ||
    !/^2\d\d text\/(markdown|plain)(?:;|$)/i.test(text.slice(end + 1))
  )
    return;
  const body = text.slice(0, end);
  if (/^\s*<(?:!doctype html|html)\b/i.test(body)) return;
  if (body.length <= limit) return body;
  const cut = Math.floor(limit / 2);
  return (
    body.slice(0, cut).replace(/[\uD800-\uDBFF]$/, "") +
    "\n[… document truncated …]\n" +
    body.slice(-cut).replace(/^[\uDC00-\uDFFF]/, "")
  );
}
