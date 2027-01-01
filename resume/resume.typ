// Yashwanth's resume template — reads a resume JSON (master.json or a tailored variant).
// Build:  bun build.ts                    (master.json -> resume.pdf)
//         bun build.ts --data variants/x.json --out variants/x.pdf
// Never hand-edit the generated PDF; edit master.json or the variant JSON instead.

#let data = json(sys.inputs.at("data", default: "master.json"))

#let basics = data.basics
#let links = basics.at("links", default: ())

#set page(
  paper: "us-letter",
  margin: (left: 0.62in, right: 0.62in, top: 0.48in, bottom: 0.45in),
  fill: white,
  numbering: none,
)
#set text(font: "New Computer Modern", size: 10pt, fill: black, hyphenate: false)
#set par(justify: false, leading: 0.52em, spacing: 0.5em)
#set list(marker: [•], indent: 0.16em, body-indent: 0.42em, spacing: 0.42em)

#let section(title) = block(above: 1em, below: 0pt, sticky: true)[
  #text(size: 12.5pt, weight: "bold", title)
  #v(0.08em)
  #line(length: 100%, stroke: 0.55pt + black)
  #v(0.55em)
]

// ---------- Header ----------
#align(center)[
  #text(size: 20pt, weight: "bold", basics.name)
  #v(0.18em)
  #text(size: 9pt)[
    #{
      let parts = ()
      for key in ("location", "phone", "email") {
        let value = basics.at(key, default: none)
        if value != none and value != "" {
          parts.push(value)
        }
      }
      parts.join(" | ")
    } \
    #links.map(l => link(l.url, text(fill: black, l.label))).join(" | ")
  ]
]

// ---------- Optional summary (tailored variants only) ----------
#let summary = data.at("summary", default: none)
#if summary != none and summary != "" [
  #section("Summary")
  #summary
]

// ---------- Education ----------
#section("Education")
#for edu in data.education [
  #grid(
    columns: (1fr, auto),
    [*#edu.institution*],
    [#text(size: 9.5pt, edu.location)],
  )
  #grid(
    columns: (1fr, auto),
    [#edu.degree#if edu.at("detail", default: "") != "" [, #edu.detail]],
    [#text(size: 9.5pt, edu.dates)],
  )
]

// ---------- Experience ----------
#let experience = data.at("experience", default: ())
#if experience.len() > 0 [
  #section("Experience")
  #for exp in experience [
    #let heading = {
      let h = exp.title
      let org = exp.at("organization", default: "")
      if org != "" { h = h + ", " + org }
      h
    }
    #grid(
      columns: (1fr, auto),
      [*#heading*],
      [#text(size: 9.5pt, exp.dates)],
    )
    #list(..exp.bullets)
  ]
]

// ---------- Technical Skills ----------
#let skills = data.at("skills", default: ())
#if skills.len() > 0 [
  #section("Technical Skills")
  #for s in skills [
    #par(leading: 0.6em)[
      #text(weight: "bold", s.category + ":") #s.items.join(", ")
    ]
  ]
]

// ---------- Projects ----------
#let projects = data.at("projects", default: ())
#if projects.len() > 0 [
  #section("Projects")
  #for p in projects [
    #block(above: 0.5em, below: 0.35em)[
      *#p.name* #h(0.25em)|#h(0.25em) #emph(p.tech.join(", "))
    ]
    #list(..p.bullets)
  ]
]

// ---------- Achievements ----------
#let achievements = data.at("achievements", default: ())
#if achievements.len() > 0 [
  #section("Achievements")
  #for a in achievements [
    #par[#text(weight: "bold", a.lead)#a.text]
  ]
]
