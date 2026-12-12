import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import type { FileContentView, OutgoingCommit } from "@spekin/contracts";
import {
  linkedProjectSource,
  viewTones,
  type LinkedProjectSource,
  type LinkedProjectView,
  type RailData,
} from "../data/linked-project";
import { SPEKIN_ALL_PROJECTS, SPEKIN_HOME } from "../home-path";
import { IntakeIcon } from "../projects/IntakeIcon";
import { IntakeBtn } from "../projects/ProjectsHome";
import { Icon, type IconName } from "../ui/Icon";

// S59 Linked project (board docs/design/spekin-canvas/project/S59-linked-project.dc.html, approved 12 Dec 2026):
// a folder linked in place, inside the Projects shell. Route /l/:link, ?stage= and ?file=. States: stages, a file,
// Deployment, push confirm, folder not found (F626 to F635). The markup and words follow the board.

const TXT: Record<string, string> = {
  ok: "ready",
  half: "in progress",
  ring: "not started",
  warn: "needs review",
  bad: "blocked",
};
const SITE: Record<string, [string, string]> = {
  up: ["ok", "Up"],
  slow: ["warn", "Slow"],
  down: ["bad", "Down"],
  not_set: ["mute", "Not set"],
};
const day = (ms: number) =>
  new Date(ms).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const plural = (n: number, one: string, many = one + "s") =>
  n + " " + (n === 1 ? one : many);
const said = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** A board button (kit btn): label, optional icon; a later control is drawn disabled with its reason. */
function Btn(props: {
  label: string;
  icon?: IconName;
  cls?: "ink" | "ghost" | "plain";
  sm?: boolean;
  does?: string;
  f?: string;
  later?: string;
  disabled?: boolean;
  onClick?: () => void;
}) {
  const {
    label,
    icon,
    cls = "ghost",
    sm,
    does,
    f,
    later,
    disabled,
    onClick,
  } = props;
  const className = "sp-btn " + cls + (sm ? " sm" : "");
  if (later) {
    return (
      <button
        type="button"
        className={className}
        data-later={later}
        disabled
        title={"Later: " + later}
      >
        {icon ? <Icon name={icon} size={14} /> : null}
        {label}
      </button>
    );
  }
  return (
    <button
      type="button"
      className={className}
      data-does={does}
      data-feature={f}
      disabled={disabled}
      onClick={onClick}
    >
      {icon ? <Icon name={icon} size={14} /> : null}
      {label}
    </button>
  );
}

function copyText(text: string) {
  if (navigator.clipboard?.writeText)
    return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
  fallbackCopy(text);
  return Promise.resolve();
}
function fallbackCopy(text: string) {
  const box = document.createElement("textarea");
  box.value = text;
  document.body.appendChild(box);
  box.select();
  document.execCommand("copy");
  box.remove();
}

function Rail({
  rail,
  current,
  onOpen,
}: {
  rail: RailData | null;
  current: string;
  onOpen: (id: string, link: boolean) => void;
}) {
  const navigate = useNavigate();
  return (
    <nav className="int-rail" aria-label="Spekin" data-feature="F121">
      <div className="int-rtop">
        <IntakeBtn
          label="New project"
          cls="ink"
          icon="plus"
          does="Opens the Create project dialog"
          feature="F130"
          onClick={() => navigate(SPEKIN_HOME, { state: { dialog: "new" } })}
        />
      </div>
      <div className="int-rtop">
        <IntakeBtn
          label="Link a folder"
          cls="ghost"
          does="Opens the Link a folder dialog: link a folder that already exists on this computer, in place"
          feature="F121"
          onClick={() =>
            navigate(SPEKIN_ALL_PROJECTS, { state: { dialog: "link" } })
          }
        />
      </div>
      <button
        type="button"
        className="int-nav"
        data-does="Opens Home: the composer and your recent projects"
        data-feature="F121"
        onClick={() => navigate(SPEKIN_HOME)}
      >
        <IntakeIcon name="home" size={16} />
        Home
      </button>
      <button
        type="button"
        className="int-nav"
        aria-current="page"
        data-does="Opens All projects"
        data-feature="F121"
        onClick={() => navigate(SPEKIN_ALL_PROJECTS)}
      >
        <IntakeIcon name="folder" size={16} />
        Projects
        {rail ? <span className="n">{rail.projects}</span> : null}
      </button>
      <div className="int-rl">
        Recent<span>newest first</span>
      </div>
      {(rail?.recent ?? []).map((r) => (
        <button
          key={(r.link ? "link:" : "") + r.id}
          type="button"
          className="int-rp"
          aria-current={r.link && r.id === current ? "page" : undefined}
          data-link-recent={r.link ? r.id : undefined}
          data-does={"Opens " + r.name}
          data-feature={r.link ? "F626" : "F121"}
          onClick={() => onOpen(r.id, r.link)}
        >
          <i className={"dot " + r.tone} />
          <span>{r.name}</span>
        </button>
      ))}
      <div className="int-rfoot">
        <button
          type="button"
          className="int-nav"
          data-does="Opens projects deleted in the last 30 days, each with Restore"
          data-feature="F134"
          onClick={() =>
            navigate(SPEKIN_ALL_PROJECTS, { state: { view: "restore" } })
          }
        >
          <IntakeIcon name="trash" size={16} />
          Recently deleted
          {rail?.deleted ? <span className="bd">{rail.deleted}</span> : null}
        </button>
        <div className="int-user">
          <IntakeIcon name="lock" size={16} />
          <span>
            <b>This computer</b>Your projects are kept here
          </span>
        </div>
      </div>
    </nav>
  );
}

/** The stage-bar line beside "n of 8 ready": the current stage, its release and the site. */
function readyLine(v: LinkedProjectView): string {
  const latest = v.releases[0];
  const site = ["up", "slow", "down"].includes(v.site.status)
    ? ", site " + v.site.status
    : "";
  return (
    (v.stages.find((s) => s.id === v.currentStage)?.name ?? v.currentStage) +
    ": " +
    (latest ? "released " + latest.tag : "no release yet") +
    site
  );
}

export function LinkedProjectScreen({
  source: given,
}: {
  source?: LinkedProjectSource;
}) {
  const source = useMemo(() => given ?? linkedProjectSource(), [given]);
  const { link = "" } = useParams();
  const [search, setSearch] = useSearchParams();
  const navigate = useNavigate();
  const [view, setView] = useState<LinkedProjectView | null | undefined>(
    undefined,
  );
  const [rail, setRail] = useState<RailData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<FileContentView | null>(null);
  const [push, setPush] = useState<OutgoingCommit[] | null>(null);
  const [pushNote, setPushNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "bad"; text: string } | null>(
    null,
  );
  const [writing, setWriting] = useState<string | null>(null);
  const [committing, setCommitting] = useState<string | null>(null);
  const [statusMenu, setStatusMenu] = useState(false);
  const [relinking, setRelinking] = useState<string | null>(null);

  const read = useCallback(async () => {
    try {
      setView(await source.open(link));
      setError(null);
    } catch (e) {
      setError(said(e));
      setView(null);
    }
  }, [source, link]);
  useEffect(() => {
    setView(undefined);
    void read();
    void source
      .rail()
      .then(setRail, () => setRail({ projects: 0, recent: [], deleted: 0 }));
  }, [read, source]);

  const stage = search.get("stage") ?? view?.currentStage ?? "planning";
  const filePath = search.get("file");
  const go = (next: { stage?: string; file?: string | null }) => {
    const p = new URLSearchParams(search);
    if (next.stage !== undefined) p.set("stage", next.stage);
    if (next.file === null || next.stage !== undefined) p.delete("file");
    if (next.file) p.set("file", next.file);
    setSearch(p);
  };

  // The file named in the link, read from the folder.
  useEffect(() => {
    if (!view?.present || !filePath) {
      setFile(null);
      return;
    }
    let live = true;
    source.content(view.id, filePath).then(
      (f) => live && setFile(f),
      (e) =>
        live &&
        setFile({
          path: filePath,
          content: "Could not read the file: " + said(e),
          truncated: false,
          binary: true,
        }),
    );
    return () => {
      live = false;
    };
  }, [source, view?.id, view?.present, filePath]);

  // The Deployment view checks the live site when it opens (D-1).
  useEffect(() => {
    if (!view?.present || stage !== "deploy" || !view.site.url) return;
    let live = true;
    source.check(view.id).then(
      () =>
        live && void source.open(view.id).then((v) => live && v && setView(v)),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [source, view?.id, view?.present, view?.site.url, stage]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (push) setPush(null);
      else if (relinking !== null) setRelinking(null);
      else if (statusMenu) setStatusMenu(false);
      else if (filePath) go({ file: null });
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const openRail = (id: string, isLink: boolean) =>
    isLink
      ? navigate("/l/" + encodeURIComponent(id))
      : navigate("/p/" + encodeURIComponent(id) + "/planning");
  const act = async (run: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setNote(null);
    try {
      await run();
      if (done) setNote({ tone: "ok", text: done });
      await read();
    } catch (e) {
      setNote({ tone: "bad", text: said(e) });
    } finally {
      setBusy(false);
    }
  };

  const crumb = "Projects · " + (view?.name ?? link);
  const shell = (main: React.ReactNode, overlay: React.ReactNode = null) => (
    <div
      className="ap-root"
      data-screen="S59"
      data-linked-project={
        view === undefined ? "loading" : view ? "ready" : "missing"
      }
    >
      <div className="int-app">
        <header className="sp-top">
          <span className="sp-mark" aria-hidden="true">
            S
          </span>
          <span className="int-crumb">{crumb}</span>
          <span className="sp-fill" />
        </header>
        <div className="int-body">
          <Rail rail={rail} current={link} onOpen={openRail} />
          {main}
          {overlay}
        </div>
      </div>
    </div>
  );

  if (view === undefined)
    return shell(
      <section
        className="int-main"
        aria-label="Linked project"
        aria-busy="true"
      />,
    );
  if (view === null) {
    return shell(
      <section className="int-main" aria-label="Linked project">
        <div className="lp">
          <p className="lp-empty">
            {error
              ? "The linked folder could not be read: " + error
              : "No folder is linked under “" + link + "”."}
          </p>
          <Btn
            label="Projects"
            does="Goes back to All projects"
            f="F626"
            onClick={() => navigate(SPEKIN_ALL_PROJECTS)}
          />
        </div>
      </section>,
    );
  }

  const v = view;
  const gone = !v.present;
  const tones = viewTones(v);
  const ready = tones.filter((t) => t === "ok").length;
  const open = v.stages.find((s) => s.id === stage) ?? v.stages[0]!;
  const [siteTone, siteWord] = SITE[v.site.status] ?? ["mute", v.site.status];
  const headPill =
    (v.stages.find((s) => s.id === v.currentStage)?.name ?? v.currentStage) +
    (v.site.status === "up" ? " · live" : "");

  const head = (
    <div className="lp-head" data-feature="F626">
      <button
        type="button"
        className="lp-back"
        data-does="Goes back to All projects, to this folder's card in Linked folders"
        data-feature="F626"
        onClick={() =>
          navigate(SPEKIN_ALL_PROJECTS, { state: { showLink: v.id } })
        }
      >
        <Icon name="back" size={14} />
        Projects
      </button>
      <div className="lp-title">
        <h1>{v.name}</h1>
        <span className="pill mute">linked</span>
        {gone ? (
          <span className="pill bad">Folder not found</span>
        ) : (
          <span className={"pill " + (v.site.status === "up" ? "ok" : "mute")}>
            {headPill}
          </span>
        )}
      </div>
      <p className="lp-path">
        <code>{v.path}</code>
        {gone ? null : (
          <span>
            {v.git
              ? v.git.branch +
                " · " +
                v.git.dirty +
                " uncommitted" +
                (v.git.ahead
                  ? " · " +
                    v.git.ahead +
                    " ahead of " +
                    (v.git.upstream || "its upstream")
                  : "")
              : "No git"}
          </span>
        )}
      </p>
      <div className="lp-acts">
        {gone ? (
          <Btn
            label="Refresh"
            sm
            later="Reads the folder again; off while the folder is not at its path"
          />
        ) : (
          <Btn
            label="Refresh"
            sm
            icon="history"
            does="Reads the folder again: files, task lists, hosting and git (POST /api/links with its path)"
            f="F626"
            disabled={busy}
            onClick={() =>
              void act(() => source.refresh(v.path), "Read again.")
            }
          />
        )}
        <Btn
          label="Copy path"
          sm
          does="Copies the folder path"
          f="F626"
          onClick={() =>
            void copyText(v.path).then(() =>
              setNote({ tone: "ok", text: "Path copied." }),
            )
          }
        />
      </div>
    </div>
  );

  const stageBar = (
    <div
      className="lp-stages"
      role="tablist"
      aria-label="Stages"
      data-feature="F627"
    >
      {v.stages.map((s, i) => {
        const t = tones[i] ?? "ring";
        return (
          <button
            key={s.id}
            type="button"
            role="tab"
            className="lp-st"
            data-stage={s.id}
            aria-selected={
              !gone && s.id === open.id
                ? "true"
                : gone && i === 0
                  ? "true"
                  : "false"
            }
            disabled={gone}
            title={gone ? "Off while the folder is not at its path" : undefined}
            data-does={
              "Shows the " +
              s.name +
              " stage: its files and what a person wrote about it"
            }
            data-feature="F627"
            onClick={() => go({ stage: s.id })}
          >
            <i className={"dot " + t} title={s.name + ": " + TXT[t]} />
            <span>{s.name}</span>
            <em>{gone ? "–" : s.files.length}</em>
          </button>
        );
      })}
      <span className="lp-ready">
        <b>{ready} of 8 ready</b>
        {gone ? null : readyLine(v)}
      </span>
    </div>
  );

  const banner = note ? (
    <div
      className={
        "sp-banner " + (note.tone === "ok" ? "ok" : "bad") + " ap-link-msg"
      }
      role={note.tone === "ok" ? "status" : "alert"}
      data-lp-hint=""
    >
      <p>{note.text}</p>
    </div>
  ) : null;

  if (gone) {
    return shell(
      <section className="int-main" aria-label={v.name}>
        <div className="lp">
          {head}
          <div
            className="sp-banner bad lp-gone"
            role="alert"
            data-feature="F635"
          >
            <span className="ib">
              <Icon name="alert" size={16} />
            </span>
            <p>
              <b>Folder not found.</b> <code>{v.path}</code> is not there any
              more. Relink points this project at the folder where it is now;
              its stages, words and history stay.
            </p>
            <Btn
              label="Relink…"
              sm
              cls="ink"
              does="Asks for the folder where the project is now (Choose in Finder or a path) and relinks it; only the same repository is accepted"
              f="F635"
              onClick={() => setRelinking("")}
            />
            <Btn
              label="Unlink"
              sm
              does="Removes the link record; the folder, wherever it is, is not touched"
              f="F635"
              disabled={busy}
              onClick={() =>
                void act(() => source.unlink(v.id)).then(() =>
                  navigate(SPEKIN_ALL_PROJECTS),
                )
              }
            />
          </div>
          {banner}
          {stageBar}
          <p className="lp-empty">
            The stages, files and Deployment view come back once the folder is
            found.
          </p>
        </div>
      </section>,
      relinking !== null ? (
        <>
          <div className="int-scrim" onClick={() => setRelinking(null)} />
          <div className="int-mod lp-push" role="dialog" aria-label="Relink">
            <div className="int-mh">
              <b>Relink {v.name}</b>
              <span className="sp-fill" />
            </div>
            <form
              className="int-mb"
              onSubmit={(e) => {
                e.preventDefault();
                const at = relinking.trim();
                if (at)
                  void act(() => source.relink(v.id, at), "Relinked.").then(
                    () => setRelinking(null),
                  );
              }}
            >
              <label className="int-fl">
                <span className="lb">Folder where the project is now</span>
                <span className="int-fi">
                  <input
                    className="ap-live-idea"
                    aria-label="Folder where the project is now"
                    value={relinking}
                    autoFocus
                    onChange={(e) => setRelinking(e.target.value)}
                  />
                </span>
              </label>
              <p className="lp-hint">
                Only a folder of the same repository is accepted. Nothing
                searches for it by itself.
              </p>
              <button
                type="submit"
                hidden
                data-does="Lets Enter press Relink"
                data-feature="F635"
              />
            </form>
            <div className="int-mf">
              <span className="sp-fill" />
              <Btn
                label="Cancel"
                cls="plain"
                does="Closes without relinking"
                f="F635"
                onClick={() => setRelinking(null)}
              />
              <Btn
                label="Relink"
                cls="ink"
                does="Points the link at this folder (POST relink)"
                f="F635"
                disabled={busy || !relinking.trim()}
                onClick={() =>
                  void act(
                    () => source.relink(v.id, relinking.trim()),
                    "Relinked.",
                  ).then(() => setRelinking(null))
                }
              />
            </div>
          </div>
        </>
      ) : null,
    );
  }

  // ---- a stage: files, then the stage's words and the task lists, or the open file ----
  const files = (
    <div className="lp-files" data-feature="F628">
      <div className="lp-sh">
        <b>Files</b>
        <span>
          {open.files.length} in {open.name}, read in place
        </span>
      </div>
      <ul role="list">
        {open.files.map((f) => (
          <li key={f}>
            <button
              type="button"
              className={"lp-file" + (f === filePath ? " on" : "")}
              aria-current={f === filePath}
              data-does={"Opens " + f + " read-only, from the folder itself"}
              data-feature="F628"
              onClick={() => go({ file: f })}
            >
              <Icon name="doc" size={14} />
              <span>{f}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
  const words = (
    <div className="lp-card" data-feature="F630">
      <div className="lp-sh">
        <b>About this stage</b>
        <span>your words, kept with the link</span>
      </div>
      {writing !== null ? (
        <>
          <textarea
            className="ap-live-idea"
            aria-label={"About " + open.name}
            rows={4}
            value={writing}
            autoFocus
            onChange={(e) => setWriting(e.target.value)}
          />
          <span className="lp-sumacts">
            <Btn
              label="Cancel"
              sm
              cls="plain"
              does="Closes the text box; nothing changes"
              f="F630"
              onClick={() => setWriting(null)}
            />
            <Btn
              label="Save"
              sm
              cls="ink"
              does="Keeps these words with the link (PATCH /api/links/{id})"
              f="F630"
              disabled={busy}
              onClick={() =>
                void act(() =>
                  source.writeSummary(v, open.id, writing.trim()),
                ).then(() => setWriting(null))
              }
            />
          </span>
        </>
      ) : (
        <>
          <p className="lp-empty">
            {open.summary ||
              "Nothing written yet. Say what " +
                open.name +
                " holds in this folder; the files stay as they are."}
          </p>
          <Btn
            label={open.summary ? "Edit the summary" : "Write a summary"}
            sm
            does="Opens a text box for the stage summary (PATCH /api/links/{id}); only the record changes, never the folder"
            f="F630"
            onClick={() => setWriting(open.summary)}
          />
        </>
      )}
    </div>
  );
  const tasks = v.tasks.map((t) => (
    <div key={t.path} className="lp-card" data-feature="F629">
      <div className="lp-sh">
        <b>Task list</b>
        <span>
          {t.path} · {t.items.filter((i) => i.done).length} of {t.items.length}{" "}
          done
        </span>
      </div>
      <ul role="list" className="lp-tasks">
        {t.items.map((i, n) => (
          <li key={n} className={i.done ? "done" : ""}>
            <i aria-hidden="true">
              {i.done ? <Icon name="check" size={12} stroke={2.5} /> : null}
            </i>
            {i.text}
          </li>
        ))}
      </ul>
    </div>
  ));
  const lines =
    file && !file.binary ? file.content.replace(/\n$/, "").split("\n") : [];
  const viewer = filePath ? (
    <div className="lp-view" data-feature="F631">
      <div className="lp-sh">
        <b>{filePath}</b>
        <span>
          {!file
            ? "reading…"
            : file.binary
              ? "read-only · binary file, not shown"
              : "read-only · " +
                (file.truncated
                  ? "first 256 KB"
                  : plural(lines.length, "line")) +
                " · from the folder"}
        </span>
        <span className="sp-fill" />
        <button
          type="button"
          className="sp-ibtn sm"
          aria-label={"Close " + filePath}
          data-does="Closes the file; the stage list stays"
          data-feature="F631"
          onClick={() => {
            go({ file: null });
            requestAnimationFrame(() =>
              document
                .querySelector<HTMLElement>(
                  '.lp-file[data-does="Opens ' +
                    filePath +
                    ' read-only, from the folder itself"]',
                )
                ?.focus(),
            );
          }}
        >
          <Icon name="x" size={16} />
        </button>
      </div>
      {file && !file.binary ? (
        <pre className="lp-code">
          {lines.map((l, i) => (
            <span key={i}>
              <em>{i + 1}</em>
              {l || " "}
            </span>
          ))}
        </pre>
      ) : null}
    </div>
  ) : null;

  // ---- Deployment: status summary, then releases newest first (D-6) ----
  const latest = v.releases[0];
  const kv = (k: string, val: React.ReactNode, sub?: React.ReactNode) => (
    <div className="lp-kv">
      <span>{k}</span>
      <b>{val}</b>
      {sub ? <em>{sub}</em> : null}
    </div>
  );
  const ahead = v.git?.ahead ?? 0;
  const summary = (
    <div className="lp-sum" data-feature="F632">
      {kv(
        "Live site",
        <>
          <span className={"pill " + siteTone}>{siteWord}</span>
          {["up", "slow"].includes(v.site.status) && v.site.responseMs
            ? " " + v.site.responseMs + " ms"
            : null}
        </>,
        v.site.url ? (
          <>
            <a
              href={v.site.url}
              target="_blank"
              rel="noreferrer"
              data-does="Opens the live site in a new tab"
              data-feature="F632"
            >
              {v.site.url.replace(/^https?:\/\//, "")}
            </a>
            {v.site.checked
              ? " · checked " + day(v.site.checked)
              : " · not checked yet"}
            {v.site.overridden ? " · set by you" : ""}
          </>
        ) : (
          "No site address in the folder"
        ),
      )}
      {kv(
        "Latest release",
        latest ? latest.tag : "None yet",
        latest
          ? day(latest.date) + " · " + latest.commit
          : "a version tag (v1.2 or v1.2.3) is a release",
      )}
      {kv(
        "Last push",
        v.lastPush ? day(v.lastPush) : "Never",
        v.git?.upstream
          ? "newest commit on " + v.git.upstream
          : "no upstream branch",
      )}
      {kv(
        "Uncommitted",
        v.git ? plural(v.git.dirty, "file") : "No git",
        v.git
          ? v.git.branch +
              " · " +
              (ahead
                ? plural(ahead, "commit") + " not pushed"
                : "nothing waiting to push")
          : "Commit and Push stay off",
      )}
      <div className="lp-sumacts">
        <Btn
          label="Check now"
          sm
          icon="globe"
          does="Checks the live site once (POST live/check, 10 s): up, slow or down"
          f="F632"
          disabled={busy || !v.site.url}
          onClick={() => void act(() => source.check(v.id))}
        />
        <span style={{ position: "relative", display: "inline-flex" }}>
          <Btn
            label="Set status…"
            sm
            does="Sets the site status by hand; it shows as an override until cleared (PUT live/override)"
            f="F632"
            onClick={() => setStatusMenu((x) => !x)}
          />
          {statusMenu ? (
            <span
              className="ap-menu ap-live-menu"
              role="menu"
              aria-label="Set the site status"
              data-feature="F632"
            >
              {(["up", "slow", "down"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="menuitem"
                  className="ap-menu-it"
                  data-does={
                    "Sets the site status to " + SITE[s]![1] + " by hand"
                  }
                  data-feature="F632"
                  onClick={() => {
                    setStatusMenu(false);
                    void act(() => source.override(v.id, s));
                  }}
                >
                  {SITE[s]![1]}
                </button>
              ))}
              <button
                type="button"
                role="menuitem"
                className="ap-menu-it"
                data-does="Clears the status set by hand; the last check shows again"
                data-feature="F632"
                onClick={() => {
                  setStatusMenu(false);
                  void act(() => source.override(v.id, null));
                }}
              >
                Clear
              </button>
            </span>
          ) : null}
        </span>
        <Btn
          label="Commit…"
          sm
          does="Commits every change in the folder with your message (git add -A, git commit)"
          f="F634"
          disabled={!v.git}
          onClick={() => setCommitting("")}
        />
        <Btn
          label="Push"
          sm
          cls="ink"
          does="Asks you first, then pushes main to its own upstream; never forced"
          f="F634"
          disabled={!v.git || !ahead}
          onClick={() => {
            setPushNote(null);
            void source
              .outgoing(v.id)
              .then(setPush, (e) => setNote({ tone: "bad", text: said(e) }));
          }}
        />
      </div>
      {committing !== null ? (
        <form
          className="lp-commit"
          onSubmit={(e) => {
            e.preventDefault();
            if (committing.trim())
              void act(async () => {
                const r = await source.commit(v.id, committing.trim());
                if (!r.ok) throw new Error(r.output || "git commit failed");
              }, "Committed.").then(() => setCommitting(null));
          }}
        >
          <input
            className="ap-live-idea"
            aria-label="Commit message"
            placeholder="What changed"
            value={committing}
            autoFocus
            onChange={(e) => setCommitting(e.target.value)}
          />
          <Btn
            label="Cancel"
            sm
            cls="plain"
            does="Closes without committing"
            f="F634"
            onClick={() => setCommitting(null)}
          />
          <button
            type="submit"
            className="sp-btn ink sm"
            disabled={busy || !committing.trim()}
            data-does="Commits with this message"
            data-feature="F634"
          >
            Commit
          </button>
        </form>
      ) : null}
    </div>
  );
  const releases = (
    <div className="lp-card" data-feature="F633">
      <div className="lp-sh">
        <b>Releases</b>
        <span>
          version tags, newest first; a release moves the project into
          Deployment
        </span>
      </div>
      {v.releases.length ? (
        <ol className="lp-rel">
          {v.releases.map((r, i) => (
            <li key={r.tag} className={i === 0 ? "latest" : undefined}>
              <b>{r.tag}</b>
              <span>{r.notes}</span>
              <em>
                {day(r.date)} · {r.commit}
              </em>
            </li>
          ))}
        </ol>
      ) : (
        <p className="lp-empty">
          No releases yet. A version tag (v1.2 or v1.2.3) is a release.
        </p>
      )}
    </div>
  );
  const branch = v.git?.branch ?? "";
  const upstream = v.git?.upstream || "its upstream";
  const pushDialog = push ? (
    <>
      <div className="int-scrim" onClick={() => setPush(null)} />
      <div
        className="int-mod lp-push"
        role="dialog"
        aria-label="Push to origin"
      >
        <div className="int-mh">
          <b>Push to origin?</b>
          <span className="sp-fill" />
          <button
            type="button"
            className="sp-ibtn sm"
            aria-label="Close"
            data-does="Closes without pushing"
            data-feature="F634"
            onClick={() => setPush(null)}
          >
            <Icon name="x" size={16} />
          </button>
        </div>
        <div className="int-mb">
          <p>
            Pushes <b>{branch}</b> to <b>{upstream}</b>:{" "}
            {plural(ahead, "commit")}. Never forced; a branch without an
            upstream is not pushed.
          </p>
          <ul role="list" className="lp-commits">
            {push.map((c) => (
              <li key={c.hash}>
                <code>{c.hash}</code>
                {c.subject}
              </li>
            ))}
          </ul>
          {v.git?.dirty ? (
            <p className="lp-hint">
              {plural(v.git.dirty, "uncommitted file")} stay on this computer.
              Commit them first if they should go too.
            </p>
          ) : null}
          {pushNote ? (
            <div className="sp-banner bad ap-link-msg" role="alert">
              <p>{pushNote}</p>
            </div>
          ) : null}
        </div>
        <div className="int-mf">
          <span className="sp-fill" />
          <Btn
            label="Cancel"
            cls="plain"
            does="Closes without pushing"
            f="F634"
            onClick={() => setPush(null)}
          />
          <Btn
            label={"Push " + plural(ahead, "commit")}
            cls="ink"
            does="Pushes main to origin/main (POST git/push with the branch and count shown here)"
            f="F634"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              source.push(v.id, branch, ahead).then(
                (r) => {
                  setBusy(false);
                  if (!r.ok) return setPushNote(r.output || "git push failed");
                  setPush(null);
                  setNote({
                    tone: "ok",
                    text:
                      "Pushed " +
                      plural(ahead, "commit") +
                      " to " +
                      upstream +
                      ".",
                  });
                  void read();
                },
                (e) => {
                  setBusy(false);
                  setPushNote(said(e));
                },
              );
            }}
          />
        </div>
      </div>
    </>
  ) : null;

  return shell(
    <section className="int-main" aria-label={v.name}>
      <div className="lp">
        {head}
        {banner}
        {stageBar}
        {open.id === "deploy" && !filePath ? (
          <div className="lp-dep">
            {summary}
            {releases}
          </div>
        ) : (
          <div className="lp-grid">
            {files}
            {viewer ?? (
              <div className="lp-side">
                {words}
                {tasks}
              </div>
            )}
          </div>
        )}
      </div>
    </section>,
    pushDialog,
  );
}
