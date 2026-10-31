import { useEffect, useState } from "react";
import styles from "./App.module.css";
import edelweiss from "./edelweiss.svg";
import { NewIssue } from "./NewIssue";
import { RunView } from "./RunView";
import { RunsList } from "./RunsList";

export function App() {
  const [path, setPath] = useState(window.location.pathname);

  useEffect(() => {
    const update = () => setPath(window.location.pathname);
    window.addEventListener("popstate", update);
    return () => window.removeEventListener("popstate", update);
  }, []);

  const navigate = (to: string) => {
    window.history.pushState({}, "", to);
    setPath(to);
  };
  const runMatch = path.match(/^\/runs\/([^/]+)$/);

  return (
    <div className={styles.appShell}>
      <header className={styles.topbar}>
        <a className={styles.brand} href="/" aria-label="EDLW/Petals home">
          <img className={styles.brandMark} src={edelweiss} alt="" />
          EDLW/Petals
        </a>
        <nav aria-label="Main navigation">
          <a href="/">Runs</a>
          <a className={styles.newLink} href="/new">New issue</a>
        </nav>
      </header>
      <main className={styles.main}>
        {path === "/new" ? (
          <NewIssue navigate={navigate} />
        ) : runMatch ? (
          <RunView runId={decodeURIComponent(runMatch[1]!)} />
        ) : (
          <RunsList />
        )}
      </main>
    </div>
  );
}
