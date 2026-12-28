import { api, shortcutLabel, useDevices, usePermissions, useScreens, useWindows } from '../api.js'
import { Icon } from '../icons.jsx'
import { Header, SaveTo, Switch, Tabs, Wave } from '../parts.jsx'
import { Desk, Layer, RESTING, useMicTest, WindowGrid } from './Stage.jsx'

const TITLES = { video: 'Video', image: 'Screenshot', audio: 'Voice' }
const MODES = [
  ['screen', 'Full screen', 'screen'],
  ['window', 'Window', 'window'],
  ['area', 'Area', 'area'],
]

/** One source or option. The second line always takes the same space, so switching it on moves nothing. */
function Option({ icon, label, on, onChange, note, children }) {
  return (
    <div className={`option ${on ? 'on' : ''}`}>
      <label><Icon name={icon} /><span className="name">{label}</span><Switch label={label} checked={on} onChange={onChange} /></label>
      <div className="detail" key={on ? 'on' : 'off'}>{children || <span className="note">{note}</span>}</div>
    </div>
  )
}

function DeviceSelect({ label, devices, value, onChange }) {
  const known = value === 'default' || devices.some((d) => d.deviceId === value)
  return (
    <select aria-label={label} value={known ? value : 'default'} onChange={(e) => onChange(e.target.value)}>
      <option value="default">System default</option>
      {devices.filter((d) => d.deviceId && d.deviceId !== 'default').map((d, i) => (
        <option key={d.deviceId} value={d.deviceId}>{d.label || `${label} ${i + 1}`}</option>
      ))}
    </select>
  )
}

/** The screen this window is on, which is the one people expect to be recorded. */
function screenHere(screens) {
  const x = window.screenX + window.outerWidth / 2
  const y = window.screenY + window.outerHeight / 2
  return screens.find(({ bounds: b }) => x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height) ?? screens.find((s) => s.primary)
}

export default function Capture({ kind, target, setTarget, settings, update, info, fail, busy }) {
  const perms = usePermissions()
  const screens = useScreens()
  const mics = useDevices('audioinput')
  const cameras = useDevices('videoinput')
  const { mode } = target
  const voice = kind === 'audio'
  const { mic, systemAudio, webcam } = settings

  const blocked = Boolean(perms) && perms.screen !== 'granted' && !(voice && !systemAudio)
  const windows = useWindows(perms?.screen === 'granted', !voice && mode === 'window', fail)
  const picked = windows?.find((w) => w.id === target.window)
  const screen = screens.find((s) => s.id === target.screen) ?? screenHere(screens)
  const silent = voice && !mic && !systemAudio
  const needsWindow = !voice && mode === 'window' && !picked
  const test = useMicTest(settings.micId, mic && !busy && kind !== 'image', fail)

  async function start() {
    test.stop()
    const options = { mode: voice ? 'audio' : mode, sourceId: picked?.id, sourceName: picked?.name, displayId: mode === 'screen' ? screen?.id : undefined }
    try {
      await api.invoke(kind === 'image' ? 'shot:take' : 'rec:start', options)
    } catch (e) {
      fail(e)
    }
  }

  const shortcut = kind === 'image'
    ? { screen: settings.shortcuts.shotScreen, area: settings.shortcuts.shotArea }[mode]
    : kind === 'video' && mode === 'screen' ? settings.shortcuts.record : null
  const action = voice || mode !== 'area' ? (kind === 'image' ? 'Take screenshot' : 'Start recording') : 'Choose area'
  const caption = blocked ? null : voice
    ? (silent ? 'Turn on a sound source to record' : mic && systemAudio ? 'Your voice and the computer’s sound' : mic ? 'Your voice' : 'The computer’s sound')
    : {
        screen: screen && `${screen.name}  ·  ${screen.width} × ${screen.height}`,
        window: picked ? picked.name : windows?.length === 0 ? null : 'Choose a window',
        area: 'Next, drag over the part you want',
      }[mode]

  return (
    <>
      <Header title={TITLES[kind]}>
        {!voice && <Tabs label="Part of the screen" options={MODES} value={mode} onChange={(next) => setTarget((t) => ({ ...t, mode: next }))} />}
      </Header>

      <section className="stage" aria-label="What will be captured">
        <Layer on={!blocked && !voice && mode !== 'window'}>
          <Desk screens={screens} current={screen} onPick={(id) => setTarget((t) => ({ ...t, screen: id }))} area={mode === 'area'}
            webcam={kind === 'video' && webcam ? settings.webcamShape : null} />
        </Layer>
        <Layer on={!blocked && !voice && mode === 'window'}>
          <WindowGrid windows={windows} chosen={picked} onPick={(w) => setTarget((t) => ({ ...t, window: w.id }))} />
        </Layer>
        <Layer on={!blocked && voice}>
          <Wave values={test.levels ?? RESTING} className={silent ? 'off' : test.levels ? 'live' : ''} />
        </Layer>
        <Layer on={blocked}>
          <div className="message">
            <Icon name="shield" size={28} />
            <p><strong>Screen recording is not allowed yet</strong><br />Turn on QuiteCapture in System Settings, then reopen the app.</p>
            <button className="btn" onClick={async () => { await api.invoke('perms:request', 'screen'); api.invoke('perms:open', 'screen') }}>Open Settings</button>
          </div>
        </Layer>
        {caption && <p className="caption" key={caption}>{caption}</p>}
      </section>

      <section className="options" key={kind} aria-label="Options">
        {kind === 'image' ? (
          <>
            <Option icon="copy" label="Copy to clipboard" on={settings.copyScreenshot} onChange={(copyScreenshot) => update({ copyScreenshot })}
              note={settings.copyScreenshot ? 'Ready to paste right away' : 'Off'} />
            <div className="option on">
              <div className="top"><Icon name="file" /><span className="name">File format</span></div>
              <div className="detail">
                <select aria-label="File format" value={settings.imageFormat} onChange={(e) => update({ imageFormat: e.target.value })}>
                  <option value="png">PNG, sharpest</option><option value="jpg">JPG, smaller file</option>
                </select>
              </div>
            </div>
          </>
        ) : (
          <>
            <Option icon="mic" label="Microphone" on={mic} onChange={(on) => update({ mic: on })} note={mic ? 'Not connected' : 'Off'}>
              {mic && mics.length > 0 && (test.levels ? (
                <><span className="level"><i style={{ scale: `${Math.max(0.02, test.levels.at(-1))} 1` }} /></span><button className="link" onClick={test.stop}>Stop</button></>
              ) : (
                <><DeviceSelect label="Microphone" devices={mics} value={settings.micId} onChange={(micId) => update({ micId })} /><button className="link" onClick={test.start}>Test</button></>
              ))}
            </Option>
            <Option icon="speaker" label="System sound" on={systemAudio} onChange={(on) => update({ systemAudio: on })}
              note={!systemAudio ? 'Off' : mic && mics.length ? 'Best with headphones' : 'Everything you hear'} />
            {!voice && (
              <Option icon="webcam" label="Webcam" on={webcam} onChange={(on) => update({ webcam: on })} note={webcam ? 'Not connected' : 'Off'}>
                {webcam && cameras.length > 0 && <DeviceSelect label="Camera" devices={cameras} value={settings.cameraId} onChange={(cameraId) => update({ cameraId })} />}
              </Option>
            )}
          </>
        )}
      </section>

      <footer className="actionbar">
        <SaveTo kind={kind} settings={settings} info={info} fail={fail} />
        {shortcut && <span className="keys"><kbd>{shortcutLabel(shortcut)}</kbd>{kind === 'video' && ' starts and stops'}</span>}
        <button className={`btn big ${kind === 'image' ? 'primary' : 'danger'}`} disabled={busy || needsWindow || silent} onClick={start}>
          {kind !== 'image' && <span className="dot" />}{action}
        </button>
      </footer>
    </>
  )
}
