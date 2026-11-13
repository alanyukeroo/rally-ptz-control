import type { ReactNode } from 'react';

export interface GuideState {
  isMac: boolean;
  cameraLive: boolean;
  isRally: boolean;
  helperConnected: boolean;
  canMove: boolean;
  hasPreset: boolean;
  homeSaved: boolean;
}

interface Step {
  done: boolean;
  title: string;
  body: ReactNode;
}

function macSteps(s: GuideState): Step[] {
  return [
    {
      done: s.cameraLive && s.isRally,
      title: 'Colok Rally ke Mac ini',
      body: (
        <>
          Kalau Chrome bertanya, pilih <b>Allow</b> untuk kamera. Pastikan <b>Logi Rally Camera</b> terpilih di menu
          kamera kanan atas.
        </>
      ),
    },
    {
      done: s.helperConnected,
      title: 'Pasang helper Mac (sekali saja per Mac)',
      body: (
        <>
          Ikuti kotak <b>“One-time setup”</b> di atas: klik <b>Copy setup command</b>, buka Terminal, paste, Return.
          Halaman ini tersambung sendiri. Label di kanan atas berubah jadi <b>Live · Mac helper</b>.
        </>
      ),
    },
    {
      done: s.hasPreset,
      title: 'Arahkan kamera, lalu simpan sebagai preset',
      body: (
        <>
          Pakai tombol panah, <b>+ / −</b> untuk zoom, atau slider di kanan. Setelah pas, klik <b>Save here</b> di salah
          satu slot preset di bawah video.
        </>
      ),
    },
    {
      done: s.homeSaved,
      title: 'Jadikan preset itu Home Rally',
      body: (
        <>
          Klik <b>🏠 Home</b> di preset tadi, lalu konfirmasi. Kamera bergerak ke preset, lalu Rally{' '}
          <b>berbunyi “tit”</b> tanda Home tersimpan. Mulai sekarang Rally selalu ke posisi ini setiap menyala, di
          laptop mana pun.
        </>
      ),
    },
  ];
}

function otherSteps(s: GuideState): Step[] {
  return [
    {
      done: s.cameraLive && s.isRally,
      title: 'Colok Rally ke laptop ini',
      body: (
        <>
          Buka halaman ini di <b>Chrome atau Edge</b>, lalu pilih <b>Allow</b> untuk “use and move your camera”.
          Pastikan <b>Logi Rally Camera</b> terpilih di menu kamera kanan atas.
        </>
      ),
    },
    {
      done: s.hasPreset,
      title: 'Arahkan kamera dan simpan preset',
      body: (
        <>
          Pakai tombol panah, <b>+ / −</b> untuk zoom, atau slider. Klik <b>Save here</b> untuk menyimpan, lalu tekan{' '}
          <b>1–6</b> untuk memanggil preset kapan saja.
        </>
      ),
    },
  ];
}

interface Props {
  state: GuideState;
  onClose: () => void;
}

/** Step-by-step guide that ticks itself off as the page detects each step being done. */
export function QuickGuide({ state, onClose }: Props) {
  const steps = state.isMac ? macSteps(state) : otherSteps(state);
  const doneCount = steps.filter((s) => s.done).length;
  const allDone = doneCount === steps.length;
  const current = steps.findIndex((s) => !s.done);

  return (
    <section className="panel guide" aria-label="Panduan cepat">
      <div className="guide-head">
        <h2>
          Panduan cepat <span className="muted small">{state.isMac ? 'Mac' : 'Windows / lainnya'}</span>
        </h2>
        <span className="guide-progress">
          {doneCount}/{steps.length} selesai
        </span>
        <button type="button" className="btn small ghost" onClick={onClose} aria-label="Tutup panduan">
          Tutup
        </button>
      </div>

      <ol className="guide-steps">
        {steps.map((s, i) => (
          <li key={s.title} className={`guide-step ${s.done ? 'is-done' : ''} ${i === current ? 'is-current' : ''}`}>
            <span className="guide-check" aria-hidden>
              {s.done ? '✓' : i + 1}
            </span>
            <div>
              <strong>{s.title}</strong>
              {!s.done && <p>{s.body}</p>}
            </div>
          </li>
        ))}
      </ol>

      {allDone && (
        <p className="guide-done">
          {state.isMac
            ? '🎉 Beres! Home Rally sudah tersimpan. Siapa pun yang memakai ruangan ini akan mulai dari posisi tersebut.'
            : '🎉 Beres! Preset tersimpan di browser ini.'}
        </p>
      )}

      <ul className="guide-notes">
        {!state.isMac && (
          <li>
            Mengubah <b>Home Rally</b> (posisi default untuk semua orang) hanya bisa dari <b>Mac</b>. Home yang sudah
            diset tetap berlaku di laptop ini.
          </li>
        )}
        <li>
          <b>Microsoft Teams</b> selalu me-reset zoom ke paling lebar saat meeting dimulai (masalah Teams). Zoom dan
          Google Meet tetap memakai posisi Home.
        </li>
        <li>Aplikasi <b>Camera</b> bawaan Windows juga me-reset zoom. Home-nya tidak terhapus.</li>
        <li>Preset di halaman ini tersimpan per laptop/browser. Yang berlaku untuk semua orang hanya Home Rally.</li>
      </ul>
    </section>
  );
}
