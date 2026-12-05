const e={"Analytics Dashboard":`display "Analytics" {
  size: [1024, 640]
  pad: 12
  gap: 12
  data {
    title: "Q4 Overview"
    kpis: [ {label:"Revenue", value:48200}, {label:"Users", value:1290}, {label:"Churn", value:3.2} ]
    series: [12, 19, 14, 23, 28, 21, 30, 26, 33, 31]
    orders: [ {id:1, who:"Ava", total:240}, {id:2, who:"Liam", total:88}, {id:3, who:"Noah", total:512}, {id:4, who:"Mia", total:175} ]
  }

  scene home {
    region header {
      pin: top
      height: 56
      background: "#0f172a"
      color: "#f8fafc"
      radius: 10
      text title_bar {
        pin: left
        content: = title + "  \xB7  " + count(kpis) + " KPIs"
        font: 18
      }
      button "Refresh" {
        pin: right
        width: 110
        background: "#1e293b"
      }
    }

    region footer {
      pin: bottom
      height: 40
      background: "#0f172a"
      color: "#94a3b8"
      text status { pin: left; content: "Live \xB7 updated just now" }
    }

    region body {
      below: header
      above: footer
      direction: row
      gap: 12
      region sidebar {
        width: ratio 0.24
        background: "#111827"
        color: "#cbd5e1"
        radius: 10
        pad: 14
        direction: column
        gap: 8
        text nav1 { content: "Dashboard" }
        text nav2 { content: "Reports"; color: "#64748b" }
        text nav3 { content: "Settings"; color: "#64748b" }
      }
      region main {
        direction: column
        gap: 12
        region card1 {
          height: 34
          background: "#0b1220"
          color: "#e2e8f0"
          radius: 10
          text h { pin: left; content: "Revenue trend"; font: 15 }
        }
        region card2 {
          height: ratio 0.55
          background: "#0b1220"
          radius: 10
          pad: 10
          chart trend { kind: line; series: = series; color: "#34d399" }
        }
        region card3 {
          background: "#0b1220"
          radius: 10
          pad: 10
          direction: column
          gap: 8
          text lh { content: "Recent orders"; color: "#94a3b8"; font: 13; height: 18 }
          list orders { items: = orders; template: "{who} \u2014 {total}" }
        }
      }
    }
  }
}
`,"Onboarding Wizard":`display "Onboarding" {
  size: [420, 720]
  pad: 16
  gap: 12
  data {
    name: "Ada"
    plan: "Pro"
  }
  scene welcome {
    default: true
    region art { pin: top; height: 220; background: "linear-gradient(135deg,#6366f1,#0ea5e9)"; radius: 16 }
    region body {
      below: art
      direction: column
      gap: 14
      text t1 { content: = "Hi " + name + " \u{1F44B}"; font: 22 }
      text t2 { content: "Let's get your workspace ready."; color: "#94a3b8" }
      button "Get started" {
        width: fill
        background: "#6366f1"
        on click { scene: connect }
      }
    }
  }
  scene connect {
    region body {
      direction: column
      gap: 14
      text t { content: "Connect your account"; font: 20 }
      input email { placeholder: "you@example.com" }
      button "Back" { width: fill; background: "#334155"; on click { scene: welcome } }
      button "Finish" { width: fill; background: "#6366f1"; on click { scene: done } }
    }
  }
  scene done {
    region body {
      direction: column
      gap: 12
      text t { content: "You're all set \u{1F389}"; font: 22 }
      text p { content: = "Plan: " + plan; color: "#94a3b8" }
      button "Restart" { width: fill; background: "#334155"; on click { scene: welcome } }
    }
  }
}
`,"HUD Overlay":`display "HUD" {
  size: [960, 540]
  data {
    speed: 128
    fuel: 64
    alert: "Navigation active"
  }
  scene drive {
    region backdrop {
      background: "linear-gradient(135deg,#0ea5e9,#312e81)"
      radius: 0
    }
    region panel {
      pin: left
      width: ratio 0.3
      background: "rgba(2,6,23,0.7)"
      color: "#e2e8f0"
      radius: 14
      pad: 16
      text sp { content: = "Speed " + speed + " km/h"; font: 20 }
      text fl { content: = "Fuel " + fuel + "%"; color: "#94a3b8" }
    }
    region toast {
      pin: bottom
      width: fill
      height: 44
      background: "rgba(234,179,8,0.9)"
      color: "#1f2937"
      radius: 10
      text msg { pin: center; content: = alert }
    }
  }
}
`,Components:`display "Components" {
  size: [980, 620]
  pad: 14
  gap: 12
  data {
    users: [
      {name:"Ava",  role:"Admin",  score:92},
      {name:"Liam", role:"Editor", score:74},
      {name:"Noa",  role:"Viewer", score:61}
    ]
    brightness: 60
  }
  scene showcase {
    region topbar {
      pin: top
      height: 48
      background: "#0f172a"
      radius: 10
      text t { pin: left; content: "Widget Gallery"; font: 16 }
    }
    region tabsCard {
      below: topbar
      width: ratio 0.74
      background: "#0b1220"
      radius: 10
      pad: 0
      tabs views {
        tab "Table" {
          region inner { pad: 10; direction: column; gap: 8
            text h { content: "Users"; color: "#94a3b8"; font: 13 }
            table users { items: = users; columns: [name, role, score] }
          }
        }
        tab "Controls" {
          region inner { pad: 10; direction: column; gap: 12
            text h { content: "Brightness"; color: "#94a3b8"; font: 13 }
            slider bright { min: 0; max: 100; value: = brightness }
            button "Apply" { width: fill; background: "#6366f1" }
          }
        }
      }
    }
    region note {
      pin: right
      below: topbar
      width: 220
      height: 180
      background: "linear-gradient(135deg,#312e81,#0ea5e9)"
      radius: 10
      text n { pin: top; content: "Toggle \u2725 Edit layout, then drag & resize me."; color: "#e0e7ff"; font: 13 }
    }
  }
}
`};export{e as SAMPLES};
