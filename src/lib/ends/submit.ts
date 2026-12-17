// Generic in-page form submission. Generalizes the pattern first proven ad
// hoc on ouo.io: build FormData from a real <form> and submit it with
// fetch()/XHR executed INSIDE the already-solved page, so the request
// carries the page's exact browser fingerprint (TLS/JA3, cookies, headers)
// instead of a mismatched one from an external HTTP client. A page that
// self-navigates shortly after load (common right after a challenge clears)
// destroys the JS execution context mid-run; this retries the whole
// find-form-and-submit step a few times rather than failing outright.
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

interface SubmitData {
    url: string;
    referer?: string;
    formSelector?: string;
    fields?: Record<string, string>;
    method?: string;
    headers?: Record<string, string>;
    waitMs?: number;
    timeout?: number;
    retries?: number;
}

function buildScript(data: SubmitData): string {
    const sel = JSON.stringify(data.formSelector || "form");
    const fields = JSON.stringify(data.fields || {});
    const method = JSON.stringify((data.method || "").toUpperCase());
    const headers = JSON.stringify(data.headers || {});
    return `(async () => {
        const form = document.querySelector(${sel});
        if (!form) return { error: "no form matched " + ${sel} };
        const fd = new FormData(form);
        const overrides = ${fields};
        for (const k in overrides) fd.set(k, overrides[k]);
        const action = form.getAttribute("action") || location.href;
        const url = new URL(action, location.href).href;
        const method = ${method} || (form.getAttribute("method") || "POST").toUpperCase();
        const extraHeaders = ${headers};
        const opts = {
            method,
            credentials: "include",
            headers: Object.assign({
                "X-Requested-With": "XMLHttpRequest",
                "Accept": "application/json, text/javascript, */*; q=0.01",
            }, extraHeaders),
        };
        if (method !== "GET" && method !== "HEAD") opts.body = fd;
        const res = await fetch(url, opts);
        const text = await res.text();
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        return { status: res.status, ok: res.ok, url: res.url, text: text.slice(0, 20000), json };
    })()`;
}

async function submit(data: SubmitData, page: any): Promise<any> {
    if (!data.url) throw new Error("Missing url");
    const timeout = Math.min(Number(data.timeout) || (global as any).timeOut || 60000, 180000);
    const retries = Math.max(1, Math.min(Number(data.retries) || 3, 10));

    await page.goto(data.url, { waitUntil: "domcontentloaded", timeout, referer: data.referer });

    const waitMs = data.waitMs !== undefined ? Math.min(Number(data.waitMs), 30000) : 1000;
    if (waitMs) await sleep(waitMs);

    const script = buildScript(data);
    let last: any = null;
    for (let i = 0; i < retries; i++) {
        try {
            last = await page.evaluate(script);
            break;
        } catch (e: any) {
            const msg = String(e?.message || e);
            if (/Execution context was destroyed|Target closed|detached Frame/i.test(msg) && i < retries - 1) {
                await sleep(500);
                continue;
            }
            throw e;
        }
    }

    return {
        ...last,
        final_url: page.url(),
        title: await page.title().catch(() => ""),
    };
}

export default submit;
