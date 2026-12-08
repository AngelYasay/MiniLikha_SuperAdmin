export function Sk({ w = '100%', h = 14, r = 8, className = '', style = {} }) {
  return (
    <span
      aria-hidden="true"
      className={`sk ${className}`.trim()}
      style={{ width: w, height: h, borderRadius: r, ...style }}
    />
  )
}

function TableSkeleton({ cols = 6, rows = 8 }) {
  return (
    <div className="card">
      <div className="flex items-center gap-3 pb-3 mb-2" style={{ borderBottom: '1px solid var(--border)' }}>
        {Array.from({ length: cols }).map((_, i) => (
          <Sk key={i} w={i === 0 ? 72 : i === 1 ? '22%' : `${Math.max(10, Math.floor(64 / cols))}%`} h={12} r={6} />
        ))}
      </div>
      <div className="flex flex-col gap-3 pt-1">
        {Array.from({ length: rows }).map((_, rIdx) => (
          <div key={rIdx} className="flex items-center gap-3 py-1.5" style={{ borderBottom: rIdx < rows - 1 ? '1px solid color-mix(in srgb, var(--border) 55%, white)' : 'none' }}>
            {Array.from({ length: cols }).map((_, cIdx) => (
              <Sk
                key={cIdx}
                w={cIdx === 0 ? 64 : cIdx === 1 ? '24%' : `${Math.max(10, Math.floor(62 / cols))}%`}
                h={cIdx === cols - 1 ? 22 : 14}
                r={cIdx === cols - 1 ? 99 : 7}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

function ToolbarSkeleton({ pills = 2 }) {
  return (
    <div className="flex flex-wrap items-center gap-2 mb-4">
      {Array.from({ length: pills }).map((_, i) => (
        <Sk key={i} w={132} h={36} r={10} />
      ))}
      <div className="flex-1" />
      <Sk w={220} h={36} r={10} />
    </div>
  )
}

export function PageSkeleton({ page = 'dashboard' }) {
  return (
    <div role="status" aria-label="Loading page content">
      {(page === 'dashboard' || page === 'org-dashboard' || page === 'reports') && (
        <>
          <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
            <div>
              <Sk w={110} h={13} r={6} className="mb-2" />
              <Sk w={250} h={32} r={10} className="mb-2" />
              <Sk w={280} h={14} r={6} />
            </div>
            <div className="flex items-center gap-2">
              <Sk w={140} h={36} r={10} />
              <Sk w={150} h={36} r={10} />
            </div>
          </div>

          <div className="grid grid-cols-4 gap-4 mb-5">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="stat-card kpi-card" style={{ padding: 18 }}>
                <div className="flex items-start gap-3">
                  <Sk w={44} h={44} r={14} style={{ flexShrink: 0 }} />
                  <div className="flex-1 min-w-0">
                    <Sk w="62%" h={12} r={6} className="mb-2" />
                    <Sk w="78%" h={24} r={8} className="mb-2" />
                    <Sk w="54%" h={11} r={6} />
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-4 mb-4">
            <div className="card col-span-2">
              <div className="flex items-start justify-between gap-3 mb-4">
                <div>
                  <Sk w={160} h={15} r={6} className="mb-2" />
                  <Sk w={220} h={12} r={6} />
                </div>
                <Sk w={132} h={30} r={10} />
              </div>
              <Sk w="100%" h={230} r={14} />
            </div>
            <div className="card">
              <Sk w={150} h={15} r={6} className="mb-2" />
              <Sk w={120} h={12} r={6} className="mb-4" />
              <div className="flex justify-center mb-4">
                <Sk w={156} h={156} r={999} />
              </div>
              <div className="flex flex-col gap-2.5">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="flex justify-between items-center">
                    <Sk w="55%" h={12} r={6} />
                    <Sk w={36} h={12} r={6} />
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-4">
            <div className="col-span-2"><TableSkeleton cols={5} rows={5} /></div>
            <div className="card">
              <Sk w={140} h={15} r={6} className="mb-2" />
              <Sk w={110} h={12} r={6} className="mb-4" />
              <div className="flex flex-col gap-3">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="flex items-center gap-3 py-1">
                    <Sk w={32} h={32} r={10} style={{ flexShrink: 0 }} />
                    <div className="flex-1 min-w-0">
                      <Sk w="68%" h={13} r={6} className="mb-1.5" />
                      <Sk w="44%" h={11} r={6} />
                    </div>
                    <Sk w={54} h={18} r={99} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}

      {page === 'organizations' && (
        <>
          <div className="flex items-center justify-between gap-4 mb-5 flex-wrap">
            <Sk w={220} h={34} r={10} />
            <Sk w={164} h={38} r={10} />
          </div>
          <div className="flex flex-col gap-4 mb-7">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="card" style={{ padding: 0, overflow: 'hidden' }}>
                <div style={{ padding: '22px 24px', minHeight: 150, display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12 }}>
                  <div>
                    <Sk w={150} h={11} r={6} className="mb-2" />
                    <Sk w={210} h={24} r={8} className="mb-2" />
                    <Sk w={290} h={13} r={6} />
                  </div>
                  <div className="flex gap-2">
                    <Sk w={132} h={34} r={8} />
                    <Sk w={84} h={34} r={8} />
                  </div>
                </div>
                <div className="grid grid-cols-5 gap-0 org-stat-strip" style={{ borderTop: '1px solid var(--border)' }}>
                  {Array.from({ length: 5 }).map((_, j) => (
                    <div key={j} className="org-stat-cell" style={{ padding: '14px 20px' }}>
                      <Sk w="55%" h={10} r={5} className="mb-2" />
                      <Sk w="70%" h={18} r={6} className="mb-1.5" />
                      <Sk w="60%" h={10} r={5} />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <TableSkeleton cols={6} rows={4} />
        </>
      )}

      {(page === 'products' || page === 'customers') && (
        <>
          <div className="flex items-center justify-between mb-5">
            <Sk w={240} h={34} r={10} />
            {page === 'customers' && <Sk w={96} h={32} r={8} />}
          </div>
          <ToolbarSkeleton pills={page === 'products' ? 3 : 1} />
          <TableSkeleton cols={page === 'products' ? 7 : 6} rows={8} />
        </>
      )}

      {page === 'inventory' && (
        <>
          <div className="mb-6">
            <Sk w={260} h={34} r={10} className="mb-2" />
            <Sk w={320} h={14} r={6} />
          </div>
          <div className="grid grid-cols-4 gap-4 mb-5">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="stat-card kpi-card" style={{ padding: 18 }}>
                <div className="flex items-start gap-3">
                  <Sk w={44} h={44} r={14} style={{ flexShrink: 0 }} />
                  <div className="flex-1">
                    <Sk w="65%" h={12} r={6} className="mb-2" />
                    <Sk w="50%" h={24} r={8} className="mb-2" />
                    <Sk w="55%" h={11} r={6} />
                  </div>
                </div>
              </div>
            ))}
          </div>
          <ToolbarSkeleton pills={3} />
          <TableSkeleton cols={7} rows={8} />
        </>
      )}

      {page === 'transactions' && (
        <>
          <div className="mb-5"><Sk w={230} h={34} r={10} /></div>
          <div className="grid grid-cols-5 gap-3 mb-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="stat-card" style={{ padding: '12px 14px' }}>
                <Sk w="70%" h={10} r={5} className="mb-2" />
                <Sk w="60%" h={18} r={6} className="mb-1.5" />
                <Sk w="80%" h={10} r={5} />
              </div>
            ))}
          </div>
          <ToolbarSkeleton pills={2} />
          <TableSkeleton cols={7} rows={8} />
        </>
      )}

      {page === 'staff' && (
        <>
          <div className="flex items-end justify-between gap-4 mb-6 flex-wrap">
            <div>
              <Sk w={220} h={34} r={10} className="mb-2" />
              <Sk w={270} h={14} r={6} />
            </div>
            <Sk w={128} h={34} r={12} />
          </div>
          <div className="grid grid-cols-3 gap-4 mb-5">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="stat-card" style={{ padding: '16px 18px' }}>
                <Sk w={70} h={14} r={6} className="mb-3" />
                <div className="flex items-end justify-between">
                  <Sk w={44} h={28} r={8} />
                  <Sk w={40} h={40} r={12} />
                </div>
              </div>
            ))}
          </div>
          <div className="flex items-center gap-3 mb-5">
            <Sk w="100%" h={40} r={12} className="flex-1" />
            <Sk w={116} h={40} r={12} />
            <Sk w={40} h={40} r={12} />
          </div>
          <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="card staff-card">
                <div className="flex flex-col items-center text-center px-4 pt-6 pb-4">
                  <Sk w={84} h={84} r={999} className="mb-3" />
                  <Sk w="62%" h={15} r={6} className="mb-2" />
                  <Sk w="48%" h={11} r={6} className="mb-2" />
                  <Sk w={54} h={20} r={99} className="mb-2" />
                  <Sk w="70%" h={11} r={6} />
                </div>
                <div className="actions">
                  <div style={{ padding: 11, display: 'flex', justifyContent: 'center' }}><Sk w={52} h={13} r={6} /></div>
                  <div style={{ padding: 11, display: 'flex', justifyContent: 'center' }}><Sk w={52} h={13} r={6} /></div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {page === 'notifications' && (
        <>
          <div className="flex items-center justify-between gap-3 mb-5 flex-wrap">
            <div>
              <Sk w={200} h={34} r={10} className="mb-2" />
              <Sk w={150} h={14} r={6} />
            </div>
            <div className="flex gap-2">
              <Sk w={120} h={34} r={8} />
              <Sk w={96} h={34} r={8} />
            </div>
          </div>
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="flex items-start gap-3.5" style={{ padding: '14px 20px', borderBottom: i < 5 ? '1px solid var(--border)' : 'none' }}>
                <Sk w={36} h={36} r={999} style={{ flexShrink: 0 }} />
                <div className="flex-1 min-w-0">
                  <div className="flex justify-between gap-3 mb-2">
                    <Sk w="72%" h={14} r={6} />
                    <Sk w={52} h={18} r={99} />
                  </div>
                  <div className="flex justify-between">
                    <Sk w={96} h={11} r={6} />
                    <Sk w={96} h={11} r={6} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {page === 'settings' && (
        <>
          <Sk w={230} h={28} r={8} className="mb-5" />
          <div className="flex flex-wrap gap-2 mb-5">
            {Array.from({ length: 4 }).map((_, i) => (
              <Sk key={i} w={128} h={34} r={10} />
            ))}
          </div>
          <div className="grid gap-5 settings-profile-grid">
            <div className="card flex flex-col items-center" style={{ padding: '32px 24px' }}>
              <Sk w={132} h={132} r={999} className="mb-4" />
              <Sk w={140} h={16} r={6} className="mb-2" />
              <Sk w={160} h={12} r={6} className="mb-3" />
              <Sk w={90} h={20} r={99} />
            </div>
            <div className="card" style={{ padding: 28 }}>
              <Sk w={160} h={16} r={6} className="mb-2" />
              <Sk w="75%" h={12} r={6} className="mb-5" />
              <div className="grid grid-cols-2 gap-4 mb-6">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i}>
                    <Sk w={90} h={11} r={5} className="mb-1.5" />
                    <Sk w="100%" h={38} r={8} />
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-4">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i}>
                    <Sk w={100} h={11} r={5} className="mb-1.5" />
                    <Sk w="100%" h={38} r={8} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

export function AppSkeleton({ page = 'dashboard' }) {
  return (
    <div className="flex flex-col h-screen overflow-hidden" role="status" aria-label="Loading MiniLikha Admin">
      <header
        className="app-header relative flex items-center gap-2 sm:gap-4 px-3 sm:px-6 flex-shrink-0"
        style={{ background: 'var(--surface)', borderBottom: '1px solid var(--border)', height: 56, zIndex: 45 }}
      >
        <Sk w={118} h={34} r={10} style={{ flexShrink: 0 }} />
        <div className="flex-1" />
        <Sk w={240} h={34} r={99} className="hidden sm:block" />
        <Sk w={30} h={30} r={999} style={{ flexShrink: 0 }} />
        <div className="flex items-center gap-2">
          <Sk w={30} h={30} r={999} style={{ flexShrink: 0 }} />
          <Sk w={86} h={14} r={6} className="hidden sm:block" />
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden">
        <aside className="sidebar flex-shrink-0 hidden sm:flex flex-col" aria-hidden="true">
          <nav className="sidebar-nav">
            {Array.from({ length: 9 }).map((_, i) => (
              <div key={i} className="sidebar-item justify-center">
                <Sk w={26} h={26} r={8} className="sk-on-primary" />
              </div>
            ))}
          </nav>
          <div className="sidebar-nav sidebar-foot">
            <div className="sidebar-item justify-center">
              <Sk w={26} h={26} r={8} className="sk-on-primary" />
            </div>
          </div>
        </aside>

        <main className="app-main flex-1 overflow-auto p-4 sm:p-6 pb-24 sm:pb-6">
          <PageSkeleton page={page} />
        </main>
      </div>

      <nav className="bottom-nav sm:hidden" aria-hidden="true" style={{ '--count': 8 }}>
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="flex-1 flex flex-col items-center gap-1 py-1.5">
            <Sk w={20} h={20} r={6} />
            <Sk w={28} h={8} r={4} />
          </div>
        ))}
      </nav>
    </div>
  )
}
