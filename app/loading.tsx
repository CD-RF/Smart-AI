export default function Loading() {
  return (
    <main className="main" aria-busy="true">
      <div className="skeleton-page" role="status" aria-live="polite">
        <span className="sr-only">正在加载页面内容</span>
        <div className="skeleton-bar skeleton-title" />
        <div className="skeleton-bar skeleton-line" />
        <div className="skeleton-bar skeleton-line short" />
        <div className="skeleton-card">
          <div className="skeleton-bar skeleton-line" />
          <div className="skeleton-bar skeleton-line" />
          <div className="skeleton-bar skeleton-line short" />
        </div>
      </div>
    </main>
  );
}
