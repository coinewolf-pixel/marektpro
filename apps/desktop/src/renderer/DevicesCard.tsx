import { useEffect, useState } from "react";
import type { Locale } from "@marketpro/shared";
import type { DesktopSettings } from "../shared/types";
import { onPhone } from "./Camera";
import { dt } from "./i18n";
import { drawSlip } from "./slip-image";
import { useDeviceAction } from "./useDeviceAction";

const SPEEDS = [1200, 2400, 4800, 9600, 19200];

/** Весы на COM-порту и чековый принтер в сети. У каждого своя проверка: видно, работает ли, ещё до продажи. */
export function DevicesCard({ locale, form, onChange }: { locale: Locale; form: DesktopSettings; onChange: (patch: Partial<DesktopSettings>) => void }) {
  const [ports, setPorts] = useState<Array<{ path: string; name: string }>>([]);
  const [weight, setWeight] = useState("");
  const [printed, setPrinted] = useState(false);
  const scales = useDeviceAction(locale);
  const printer = useDeviceAction(locale);
  useEffect(() => {
    if (!onPhone()) void window.marketpro.listSerialPorts().then(setPorts).catch(() => setPorts([]));
  }, []);
  // сохранённый порт показываем, даже если весы сейчас отключены
  const options = form.scalesComPort && !ports.some((port) => port.path === form.scalesComPort) ? [{ path: form.scalesComPort, name: "" }, ...ports] : ports;

  return (
    <>
      {onPhone() ? null : (
        <section className="block">
          <h3>{dt(locale, "status.scales")}</h3>
          <p className="hint">{dt(locale, "scales.hint")}</p>
          <div className="formgrid">
            <label>{dt(locale, "scales.port")}
              <select value={form.scalesComPort} onChange={(e) => onChange({ scalesComPort: e.target.value })}>
                <option value="">{dt(locale, "label.none")}</option>
                {options.map((port) => <option key={port.path} value={port.path}>{port.name && !port.name.includes(port.path) ? `${port.path} · ${port.name}` : port.name || port.path}</option>)}
              </select>
            </label>
            <label>{dt(locale, "scales.speed")}
              <select value={form.scalesBaudRate} onChange={(e) => onChange({ scalesBaudRate: Number(e.target.value) })}>
                {SPEEDS.map((speed) => <option key={speed} value={speed}>{speed}</option>)}
              </select>
            </label>
          </div>
          <div className="row">
            <button
              disabled={scales.busy || !form.scalesComPort}
              onClick={() => {
                setWeight("");
                void scales.run(async () => {
                  const { weightKg, stable } = await window.marketpro.testScales({ comPort: form.scalesComPort, baudRate: form.scalesBaudRate });
                  setWeight(`${weightKg.toFixed(3)} ${dt(locale, "scales.kg")}${stable ? "" : `, ${dt(locale, "scales.moving")}`}`);
                });
              }}
            >
              {dt(locale, scales.busy ? "scales.reading" : "scales.test")}
            </button>
            {weight && <span className="ok">{weight}</span>}
          </div>
          {scales.error && <div className="error">{scales.error}</div>}
        </section>
      )}
      <section className="block">
        <h3>{dt(locale, "slip.title")}</h3>
        <p className="hint">{dt(locale, "slip.hint")}</p>
        <div className="formgrid">
          <label>{dt(locale, "slip.host")}
            <input value={form.printerHost} inputMode="decimal" placeholder="192.168.1.60" onChange={(e) => onChange({ printerHost: e.target.value.trim() })} />
          </label>
        </div>
        <div className="row">
          <button
            disabled={printer.busy || !form.printerHost}
            onClick={() => {
              setPrinted(false);
              void printer
                .run(async () =>
                  window.marketpro.testPrinter({
                    host: form.printerHost,
                    image: await drawSlip([{ left: "MarketPro", size: 34, bold: true, center: true }, { left: dt("hy", "slip.testText"), center: true }, { left: dt("ru", "slip.testText"), center: true }]),
                  })
                )
                .then(setPrinted);
            }}
          >
            {dt(locale, printer.busy ? "label.printing" : "slip.test")}
          </button>
          {printed && <span className="ok">{dt(locale, "label.sent")}</span>}
        </div>
        {printer.error && <div className="error">{printer.error}</div>}
      </section>
    </>
  );
}
