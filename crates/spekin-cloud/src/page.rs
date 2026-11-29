//! The browser pages of Spekin cloud: the activation page the CLI's URL opens, and its results.
//! Plain HTML with inline styles, no script; colours follow the light and dark system theme.

fn esc(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            '&' => "&amp;".to_string(),
            '<' => "&lt;".to_string(),
            '>' => "&gt;".to_string(),
            '"' => "&quot;".to_string(),
            '\'' => "&#39;".to_string(),
            c => c.to_string(),
        })
        .collect()
}

const STYLE: &str = r#"
:root{--bg:#f6f5f1;--card:#fff;--ink:#1d1d1b;--muted:#6b6a65;--line:#dedcd5;--accent:#2f5d50;--accent-ink:#fff;--bad:#a3302a;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#161615;--card:#1f1f1d;--ink:#ecebe6;--muted:#a3a29b;--line:#34332f;--accent:#7fb8a4;--accent-ink:#10201b;--bad:#f08a80}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;padding:16px}
main{width:100%;max-width:400px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:28px}
.brand{font-weight:700;letter-spacing:.02em;margin:0 0 20px}h1{font-size:20px;margin:0 0 6px}p{margin:0 0 16px;color:var(--muted)}
label{display:block;font-size:13px;font-weight:600;margin:14px 0 6px}input{width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:transparent;color:var(--ink);font:inherit}
input[name=code]{font-family:ui-monospace,Menlo,monospace;letter-spacing:.12em;text-transform:uppercase}
.row{display:flex;gap:8px;margin-top:20px}button{flex:1;padding:10px 12px;border-radius:8px;border:1px solid var(--accent);background:var(--accent);color:var(--accent-ink);font:inherit;font-weight:600;cursor:pointer}
button.alt{background:transparent;color:var(--accent)}button.link{flex:none;border:0;background:none;color:var(--muted);padding:0;margin-top:16px;font-weight:400;text-decoration:underline}
.error{color:var(--bad);border:1px solid var(--bad);border-radius:8px;padding:8px 12px;margin:0 0 12px}.hint{font-size:13px;margin-top:6px}
"#;

fn shell(title: &str, body: &str) -> String {
    format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>{} · Spekin cloud</title><style>{STYLE}</style></head><body><main><p class=\"brand\">Spekin cloud</p>{body}</main></body></html>",
        esc(title)
    )
}

pub fn home() -> String {
    shell(
        "Spekin cloud",
        "<h1>Spekin cloud</h1><p>Sign in from the app: Settings, then Sign up / Sign in. The app shows a code and opens this site to confirm it.</p>",
    )
}

pub fn activate(code: &str, email: &str, name: &str, error: Option<&str>) -> String {
    let error = error
        .map(|e| {
            format!(
                "<p class=\"error\" role=\"alert\" id=\"activate-error\">{}</p>",
                esc(e)
            )
        })
        .unwrap_or_default();
    let body = format!(
        r#"<h1>Connect the app</h1><p>Check that the code matches the one the app shows, then sign in or create an account.</p>{error}
<form method="post" action="/activate" id="activate-form">
<label for="code">Code</label><input id="code" name="code" value="{code}" placeholder="WDJB-MJHT" autocomplete="one-time-code" required>
<label for="email">Email</label><input id="email" name="email" type="email" value="{email}" autocomplete="email" required>
<label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required>
<label for="name">Name <span class="hint">(new accounts only, optional)</span></label><input id="name" name="name" value="{name}" autocomplete="name">
<div class="row"><button type="submit" name="intent" value="signin" id="signin">Sign in</button><button type="submit" name="intent" value="signup" class="alt" id="signup">Create account</button></div>
</form>
<form method="post" action="/activate"><input type="hidden" name="code" value="{code}"><button type="submit" name="intent" value="deny" class="link" id="deny" formnovalidate>This was not me</button></form>"#,
        code = esc(code),
        email = esc(email),
        name = esc(name),
    );
    shell("Connect the app", &body)
}

pub fn done(title: &str, message: &str) -> String {
    shell(
        title,
        &format!(
            "<h1 id=\"activate-done\">{}</h1><p>{}</p>",
            esc(title),
            esc(message)
        ),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_a_person_typed_is_escaped() {
        let html = activate("<b>", "a\"@x.example", "O'Hara", Some("<script>"));
        assert!(html.contains("value=\"&lt;b&gt;\""));
        assert!(html.contains("a&quot;@x.example"));
        assert!(html.contains("O&#39;Hara"));
        assert!(html.contains("&lt;script&gt;") && !html.contains("<script>"));
    }
}
