// Synthetic output of `takt panel --json --demo fleet` and `... accounts`, without fields the plugin ignores.
// Added by hand: an Interactive machine, a second graphics card and the reset of a single model's limit.
// Never replace it with real output, which names real machines and projects.
export const demoFleet = {
  "log": [
    {
      "job": {
        "project": "studio",
        "cores": 1,
        "memory": 512,
        "started": 1797600892844,
        "ended": 1797601072844
      },
      "exit_code": 1,
      "who": "studio",
      "id": "build-17",
      "at": 1797601072844,
      "facts": [
        "studio · mini",
        "build-17",
        "3m00s on mini",
        "Exit code · 1",
        "Reserved · 1 cores · 512 MB"
      ],
      "kind": "recent",
      "machine": "mini",
      "priority": "P3",
      "cpu": 1,
      "memory": 512,
      "title": "Package app",
      "subtitle": "P3 · mini",
      "detail": "studio · mini",
      "hint": "3m00s",
      "badge": "failed"
    }
  ],
  "wait": "wait p50 5s · p90 32s",
  "view": "fleet",
  "summary": "3 hosts · 2 running · 1 queued",
  "rows": [
    {
      "host": {
        "os": "Linux",
        "vram": [
          {
            "name": "RTX 4090",
            "total_mb": 24576,
            "used_mb": 12288,
            "held_mb": 1024
          },
          {
            "name": "RTX A2000",
            "total_mb": 12288,
            "used_mb": 2048,
            "held_mb": 0
          }
        ]
      },
      "kind": "machine",
      "cores": 24,
      "total_mb": 65536,
      "title": "atlas",
      "subtitle": "linux · amd64 · 1 job",
      "detail": "GPU 16% · 608G free disk · ↓ 12 K/s · ↑ 0 B/s",
      "badge": "ready",
      "highlight": true,
      "stats": [
        {
          "name": "CPU",
          "value": "72%",
          "hint": "load 5.1",
          "samples": [
            [14, 3],
            [23, 5],
            [42, 8],
            [38, 8],
            [51, 10],
            [48, 10],
            [69, 14],
            [35, 7],
            [12, 2],
            [16, 3],
            [30, 6],
            [41, 8],
            [20, 4],
            [19, 4],
            [45, 9],
            [68, 14],
            [74, 15],
            [54, 11],
            [49, 10],
            [60, 12]
          ]
        },
        {
          "name": "MEM",
          "value": "63% · 23.5G free",
          "hint": "pressure 0.0%",
          "samples": [
            [44, 0],
            [45, 0],
            [46, 0],
            [47, 0],
            [48, 0],
            [49, 0],
            [50, 0],
            [51, 0],
            [52, 0],
            [53, 0],
            [54, 0],
            [55, 0],
            [56, 0],
            [57, 0],
            [58, 0],
            [59, 0],
            [60, 0],
            [61, 0],
            [62, 0],
            [63, 0]
          ]
        },
        {
          "name": "GPU",
          "value": "16%",
          "hint": "12.0/24.0G",
          "samples": [
            [16, 0],
            [33, 0],
            [50, 0],
            [16, 0],
            [33, 0],
            [50, 0],
            [16, 0],
            [33, 0],
            [50, 0],
            [16, 0],
            [33, 0],
            [50, 0],
            [16, 0],
            [33, 0],
            [50, 0],
            [16, 0],
            [33, 0],
            [50, 0],
            [16, 0],
            [33, 0]
          ]
        },
        {
          "name": "DSK",
          "value": "608G free",
          "hint": "R 586 K/s · W 123 K/s",
          "samples": [
            [140000, 0],
            [230000, 42000],
            [420000, 84000],
            [380000, 126000],
            [510000, 0],
            [480000, 42000],
            [690000, 84000],
            [350000, 126000],
            [120000, 0],
            [160000, 42000],
            [300000, 84000],
            [410000, 126000],
            [200000, 0],
            [190000, 42000],
            [450000, 84000],
            [680000, 126000],
            [740000, 0],
            [540000, 42000],
            [490000, 84000],
            [600000, 126000]
          ]
        },
        {
          "name": "NET",
          "value": "↓ 12 K/s",
          "hint": "↑ 0 B/s",
          "samples": [
            [0, 0],
            [2400, 1300],
            [4800, 2600],
            [7200, 0],
            [9600, 1300],
            [12000, 2600],
            [14400, 0],
            [0, 1300],
            [2400, 2600],
            [4800, 0],
            [7200, 1300],
            [9600, 2600],
            [12000, 0],
            [14400, 1300],
            [0, 2600],
            [2400, 0],
            [4800, 1300],
            [7200, 2600],
            [9600, 0],
            [12000, 1300]
          ]
        }
      ],
      "meters": [
        {
          "name": "CPU",
          "used": 72,
          "hint": "load 5.1"
        },
        {
          "name": "RAM",
          "used": 63.28125,
          "hint": "23.5G free"
        }
      ]
    },
    {
      "host": {
        "os": "macOS",
        "interactive": true,
        "reserved_cpu": 2,
        "reserved_mem": 4096
      },
      "kind": "machine",
      "cores": 10,
      "total_mb": 16384,
      "title": "mini",
      "subtitle": "darwin · arm64 · 1 job",
      "hint": "Interactive · Auto-sleep",
      "badge": "ready",
      "highlight": true,
      "stats": [
        {
          "name": "CPU",
          "value": "41%",
          "hint": "load 2.4"
        },
        {
          "name": "MEM",
          "value": "44% · 8.9G free"
        }
      ],
      "meters": [
        {
          "name": "CPU",
          "used": 41,
          "hint": "load 2.4"
        },
        {
          "name": "RAM",
          "used": 44.140625,
          "hint": "8.9G free"
        }
      ]
    },
    {
      "group": 2,
      "host": {
        "os": "Windows"
      },
      "kind": "machine",
      "title": "notebook",
      "subtitle": "windows · amd64 · 0 jobs",
      "badge": "asleep"
    },
    {
      "job": {
        "project": "journal",
        "cores": 8,
        "memory": 12288,
        "started": 1797601552844
      },
      "tags": [
        "here"
      ],
      "who": "journal",
      "id": "test-18",
      "facts": [
        "journal · atlas",
        "test-18",
        "Reserved · 8 cores · 12288 MB"
      ],
      "kind": "job",
      "machine": "atlas",
      "priority": "P0",
      "cpu": 8,
      "memory": 12288,
      "title": "Unit tests",
      "subtitle": "P0 · atlas · 4m00s",
      "detail": "journal · 8 cores · 12G reserved",
      "hint": "4m00s",
      "badge": "running",
      "highlight": true
    },
    {
      "job": {
        "project": "studio",
        "cores": 6,
        "memory": 4096,
        "started": 1797601672844
      },
      "tags": [
        "here"
      ],
      "who": "studio",
      "id": "build-19",
      "facts": [
        "studio · mini",
        "build-19",
        "Reserved · 6 cores · 4096 MB"
      ],
      "kind": "job",
      "machine": "mini",
      "priority": "P1",
      "cpu": 6,
      "memory": 4096,
      "title": "Xcode build",
      "subtitle": "P1 · mini · 2m00s",
      "detail": "studio · 6 cores · 4G reserved",
      "hint": "2m00s",
      "badge": "running",
      "highlight": true
    },
    {
      "job": {
        "project": "engine",
        "cores": 8,
        "memory": 16384,
        "created": 1797601612844
      },
      "who": "engine",
      "id": "test-20",
      "facts": [
        "engine",
        "test-20",
        "Asked · 8 cores · 16384 MB"
      ],
      "kind": "queue",
      "priority": "P2",
      "cpu": 8,
      "memory": 16384,
      "title": "Integration tests",
      "subtitle": "P2 · wait 3m00s",
      "detail": "engine · 8 cores · 16G asked",
      "hint": "wait 3m00s",
      "badge": "queued",
      "wait_short": "Waits for GPU memory",
      "warning": "Needs 14G of GPU memory. 11G available on atlas."
    }
  ],
  "demo": true
}

export const demoAccounts = {
  "view": "accounts",
  "summary": "4 accounts · 3 providers",
  "rows": [
    {
      "title": "Claude Code",
      "subtitle": "Work · Max 20x",
      "badge": "Selected",
      "highlight": true,
      "meters": [
        {
          "name": "Session",
          "used": 68,
          "hint": "2h 13m",
          "tooltip": "Resets Fri 18 Dec 17:03 CET"
        },
        {
          "markers": [
            {
              "name": "Fable",
              "used": 72
            }
          ],
          "name": "Weekly",
          "used": 42,
          "hint": "3d 2h",
          "tooltip": "Resets Mon 21 Dec 17:49 CET · Fable 72.0% · Resets Tue 22 Dec 09:00 CET · Updated 14:10"
        }
      ],
      "provider": "claude",
      "account": "work"
    },
    {
      "title": "Claude Code",
      "subtitle": "Personal · Pro",
      "meters": [
        {
          "name": "Session",
          "used": 14,
          "hint": "3h 41m",
          "tooltip": "Resets Fri 18 Dec 18:31 CET"
        },
        {
          "name": "Weekly",
          "used": 23,
          "hint": "5d 11h",
          "tooltip": "Resets Thu 24 Dec 02:49 CET"
        }
      ],
      "provider": "claude",
      "account": "home"
    },
    {
      "title": "Codex",
      "subtitle": "Studio · Business",
      "badge": "Selected",
      "highlight": true,
      "meters": [
        {
          "name": "Session",
          "used": 92,
          "hint": "22m",
          "tooltip": "Resets Fri 18 Dec 15:12 CET"
        },
        {
          "name": "Weekly",
          "used": 52,
          "hint": "1d 15h",
          "tooltip": "Resets Sun 20 Dec 06:49 CET"
        }
      ],
      "provider": "codex",
      "account": "studio"
    },
    {
      "title": "Antigravity",
      "subtitle": "Personal · Pro",
      "badge": "Selected",
      "highlight": true,
      "meters": [
        {
          "name": "Gemini",
          "used": 32,
          "hint": "3h 05m",
          "tooltip": "Resets Fri 18 Dec 17:55 CET"
        },
        {
          "name": "Claude",
          "used": 17,
          "hint": "1h 15m",
          "tooltip": "Resets Fri 18 Dec 16:05 CET"
        }
      ],
      "provider": "agy",
      "account": "home"
    }
  ],
  "demo": true
}
