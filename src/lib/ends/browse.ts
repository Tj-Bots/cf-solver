const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function browse(data: any, page: any): Promise<any> {
    if (!data.url) throw new Error("Missing url");
    const timeout = Math.min(Number(data.timeout) || (global as any).timeOut || 60000, 180000);
    const nav: any[] = [];

    page.removeAllListeners("request");
    page.removeAllListeners("response");
    await page.setRequestInterception(true);
    page.on("request", async (req: any) => {
        try {
            const t = req.resourceType();
            if (t === "image" || t === "font" || t === "media") await req.abort();
            else await req.continue();
        } catch (_) { }
    });
    page.on("response", (res: any) => {
        try {
            const req = res.request();
            if (req.isNavigationRequest() && req.frame() === page.mainFrame()) {
                nav.push({ status: res.status(), url: res.url().slice(0, 200), location: (res.headers()["location"] || "").slice(0, 200) });
            }
        } catch (_) { }
    });

    await page.goto(data.url, { waitUntil: "domcontentloaded", timeout, referer: data.referer });
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
        const title = await page.title().catch(() => "");
        if (!/just a moment|attention required|checking your browser/i.test(title)) break;
        await sleep(500);
    }
    if (data.waitMs) await sleep(Math.min(Number(data.waitMs), 30000));

    const out: any = { nav };
    if (data.script) {
        try {
            out.result = await page.evaluate(`(async () => { ${data.script} })()`);
        } catch (e: any) { out.script_error = String(e.message).slice(0, 120); }
    }
    if (data.afterMs) await sleep(Math.min(Number(data.afterMs), 30000));
    out.final_url = page.url();
    out.title = await page.title().catch(() => "");
    if (data.html) out.html = (await page.content().catch(() => "")).slice(0, Number(data.html));
    out.user_agent = await page.evaluate("navigator.userAgent").catch(() => "");
    const full = data.fullCookies === true || data.fullCookies === "true";
    const shape = (c: any) => full
        ? { name: c.name, value: String(c.value), domain: c.domain, path: c.path, expires: c.expires, httpOnly: c.httpOnly, secure: c.secure, sameSite: c.sameSite }
        : { name: c.name, value: String(c.value).slice(0, 80), domain: c.domain };
    const hosts: string[] = [];
    for (const u of [out.final_url, ...((out.nav || []).map((n: any) => n.url))]) {
        try { const h = new URL(u).hostname; if (h && !hosts.includes(h)) hosts.push(h); } catch (_) { }
    }
    const all = data.allCookies === true || data.allCookies === "true";
    const pick = (list: any[]) => all ? list : list.filter((c: any) => {
        const d = String(c.domain || "").replace(/^\./, "").toLowerCase();
        return hosts.some(h => h.toLowerCase() === d || h.toLowerCase().endsWith("." + d));
    });
    try {
        const cl = await page.createCDPSession();
        const r = await cl.send("Network.getAllCookies");
        out.cookies = pick(r.cookies).map(shape);
        await cl.detach().catch(() => { });
    } catch (_) {
        out.cookies = pick(await page.cookies()).map(shape);
    }
    return out;
}

export = browse;
