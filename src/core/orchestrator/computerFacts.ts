import type { DeviceSsh, DeviceView } from "@shared/devices";
import type { RunningDeviceVersion } from "../connection/connectionTypes";

/**
 * How the first mate's own computer reaches a computer over the captain's
 * own SSH (docs/devices.md, "What the first mate knows of SSH"): the address
 * the captain added it at, and this computer's SSH connection to it now.
 * `state` is absent while this computer keeps no such connection, such as
 * before its connections start.
 */
export type ComputerSshFact = {
  address: string;
  state?: DeviceSsh["state"];
  reason?: DeviceSsh["reason"];
};

export type RunningComputerVersion = {
  id: string;
  name: string;
  role: string;
  connected: boolean;
  version: string | null;
  /** Only on a computer added by its address; never guessed for one joined another way. */
  ssh?: ComputerSshFact;
};

function sshFact(device: DeviceView): ComputerSshFact | undefined {
  if (!device.remoteLogin) return undefined;
  return {
    address: device.remoteLogin,
    ...(device.ssh ? { state: device.ssh.state } : {}),
    ...(device.ssh?.reason ? { reason: device.ssh.reason } : {}),
  };
}

/**
 * The first mate's per-turn `computer_versions` facts: this computer, then
 * each device on the list with every live hello it said, or one line
 * reading not connected with its version unknown (INF-1607).
 */
export function runningComputerVersions(input: {
  home: { name: string; version: string };
  devices: readonly DeviceView[];
  running: readonly RunningDeviceVersion[];
}): RunningComputerVersion[] {
  return [
    {
      id: "this-mac",
      name: input.home.name,
      role: "home",
      connected: true,
      version: input.home.version,
    },
    ...input.devices.flatMap((device): RunningComputerVersion[] => {
      const ssh = sshFact(device);
      const live = input.running.filter((row) => row.deviceId === device.id);
      const lines =
        live.length > 0
          ? live.map((row) => ({
              id: device.id,
              name: device.name,
              role: row.role,
              connected: true,
              version: row.version,
            }))
          : [
              {
                id: device.id,
                name: device.name,
                role: device.kind,
                connected: false,
                version: null,
              },
            ];
      return ssh ? lines.map((line) => ({ ...line, ssh })) : lines;
    }),
  ];
}
