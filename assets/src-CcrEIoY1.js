import{o as e}from"./rolldown-runtime-C0FnF6B9.js";import{D as t,L as n,d as r,v as i}from"./src-BakO_YMZ.js";import{Ci as a,D as o,Dn as s,Fi as c,K as l,Pn as u,Pt as d,Rn as f,an as p,ct as m,en as h,fn as g,ft as _,in as v,kt as y,n as b,nn as x,on as S,ot as C,pr as w,qn as T,x as E}from"./src-B5ApejXe.js";import{t as D}from"./Link-CdNBC5IQ.js";import{t as O}from"./util-CIuJoRXW.js";import{A as k,E as A,P as j,k as M}from"./index-DWa5zAZu.js";var N=e(a(),1),P=w((0,N.jsx)(`path`,{d:`M16.01 11H4v2h12.01v3L20 12l-3.99-4z`}),`ArrowRightAlt`),F=e(c()),I=e(j());function L(){I.default.send({hitType:`pageview`,page:`/doc`});let{params:{currentTab:e}}=_(`/doc/:currentTab`)??{params:{currentTab:``}};return S(x,{children:[S(s,{container:!0,sx:{px:2,py:1},children:[p(s,{sx:{flexGrow:1},children:p(T,{variant:`h6`,children:`Documentation`})}),p(s,{children:p(T,{variant:`h6`,children:p(y,{color:`info`,children:`Version 3`})})})]}),p(n,{}),p(u,{children:S(s,{container:!0,spacing:1,children:[p(s,{size:{xs:12,md:2},children:p(x,{bgt:`light`,sx:{height:`100%`},children:S(M,{orientation:`vertical`,value:e,"aria-label":`Documentation Navigation`,sx:{borderRight:1,borderColor:`divider`},children:[p(k,{label:`Overview`,value:``,component:A,nativeButton:!1,to:``}),p(k,{label:`Key naming convention`,value:`KeyNaming`,component:A,nativeButton:!1,to:`KeyNaming`}),p(k,{label:p(`code`,{children:`StatKey`}),value:`StatKey`,component:A,nativeButton:!1,to:`StatKey`}),p(k,{label:p(`code`,{children:`ArtifactSetKey`}),value:`ArtifactSetKey`,component:A,nativeButton:!1,to:`ArtifactSetKey`}),p(k,{label:p(`code`,{children:`CharacterKey`}),value:`CharacterKey`,component:A,nativeButton:!1,to:`CharacterKey`}),p(k,{label:p(`code`,{children:`WeaponKey`}),value:`WeaponKey`,component:A,nativeButton:!1,to:`WeaponKey`}),p(k,{label:p(`code`,{children:`MaterialKey`}),value:`MaterialKey`,component:A,nativeButton:!1,to:`MaterialKey`}),p(k,{label:`Version History`,value:`VersionHistory`,component:A,nativeButton:!1,to:`VersionHistory`})]})})}),p(s,{size:{xs:12,md:10},children:p(x,{bgt:`light`,sx:{height:`100%`},children:p(u,{children:p(F.Suspense,{fallback:p(g,{variant:`rectangular`,width:`100%`,height:600}),children:S(m,{children:[p(C,{index:!0,element:p(H,{})}),p(C,{path:`/VersionHistory`,element:p(Y,{})}),p(C,{path:`/MaterialKey`,element:p(J,{})}),p(C,{path:`/ArtifactSetKey`,element:p(G,{})}),p(C,{path:`/WeaponKey`,element:p(q,{})}),p(C,{path:`/CharacterKey`,element:p(K,{})}),p(C,{path:`/StatKey`,element:p(W,{})}),p(C,{path:`/KeyNaming`,element:p(U,{})})]})})})})})]})})]})}var R=`interface IGOOD {
  format: "GOOD" // A way for people to recognize this format.
  version: number // GOOD API version.
  source: string // The app that generates this data.
  characters?: ICharacter[]
  artifacts?: IArtifact[]
  weapons?: IWeapon[]
  materials?: { // Added in version 2
    [key:MaterialKey]: number
  }
}`,z=`interface IArtifact {
  setKey: SetKey //e.g. "GladiatorsFinale"
  slotKey: SlotKey //e.g. "plume"
  level: number //0-20 inclusive
  rarity: number //1-5 inclusive
  mainStatKey: StatKey
  location: CharacterKey|"" //where "" means not equipped.
  lock: boolean //Whether the artifact is locked in game.
  substats: ISubstat[]
  // Below are new to GOOD 3
  totalRolls?: number // 3-9 for valid 5* artifacts; includes starting rolls
  astralMark?: boolean // Favorite star in-game
  elixirCrafted?: boolean // Flag for if the artifact was created using Sanctifying Elixir. This guarantees the main stat + 2 additional rolls on the first 2 substats
  unactivatedSubstats?: ISubstat[] // Unactivated substat(s). Once a substat is activated, it should be moved to \`substats\` instead
}

interface ISubstat {
  key: StatKey //e.g. "critDMG_"
  value: number //e.g. 19.4
  // Below is new to GOOD 3
  initialValue?: number // Initial roll of the artifact, if it is known. This includes the first roll of this stat, even if it was not revealed initially e.g. from \`unactivatedSubstats\`
}

type SlotKey = "flower" | "plume" | "sands" | "goblet" | "circlet"`,B=`interface IWeapon {
  key: WeaponKey //"CrescentPike"
  level: number //1-90 inclusive
  ascension: number //0-6 inclusive. need to disambiguate 80/90 or 80/80
  refinement: number //1-5 inclusive
  location: CharacterKey | "" //where "" means not equipped.
  lock: boolean //Whether the weapon is locked in game.
}`,V=`interface ICharacter {
  key: CharacterKey //e.g. "Rosaria"
  level: number //1-100 inclusive
  constellation: number //0-6 inclusive
  ascension: number //0-6 inclusive. need to disambiguate 80/90 or 80/80
  talent: { //does not include boost from constellations. 1-15 inclusive
    auto: number
    skill: number
    burst: number
  }
}`;function H(){return S(v,{children:[p(T,{gutterBottom:!0,variant:`h4`,children:`Genshin Open Object Description (GOOD)`}),S(T,{gutterBottom:!0,children:[p(`strong`,{children:`GOOD`}),` is a data format description to map Genshin Data into a parsable JSON. This is intended to be a standardized format to allow Genshin developers/programmers to transfer data without needing manual conversion.`]}),p(T,{gutterBottom:!0,children:`As of version 6.0.0, Genshin Optimizer's database export conforms to this format.`}),p(h,{text:R}),p(`br`,{}),p(T,{gutterBottom:!0,variant:`h4`,children:`Artifact data representation`}),p(h,{text:z}),p(`br`,{}),p(T,{gutterBottom:!0,variant:`h4`,children:`Weapon data representation`}),p(h,{text:B}),p(`br`,{}),p(T,{gutterBottom:!0,variant:`h4`,children:`Character data representation`}),p(h,{text:V})]})}function U(){return S(x,{children:[p(u,{children:p(T,{children:`Key Naming Convention`})}),p(n,{}),S(u,{children:[S(T,{gutterBottom:!0,children:[`The keys in the GOOD format, like Artifact sets, weapon keys, character keys, are all in `,p(`strong`,{children:`PascalCase`}),`. This makes the name easy to derive from the in-game text, assuming no renames occur. If a rename is needed, then the standard will have to increment versions. (Last change was in 1.2 when the Prototype weapons were renamed)`]}),S(T,{gutterBottom:!0,children:[` `,`To derive the PascalKey from a specific name, remove all symbols from the name, and Capitalize each word:`]}),S(T,{children:[p(`code`,{children:`Gladiator's Finale`}),` `,p(P,{sx:{verticalAlign:`bottom`}}),` `,p(`code`,{children:`GladiatorsFinale`})]}),S(T,{children:[p(`code`,{children:`Spirit Locket of Boreas`}),` `,p(P,{sx:{verticalAlign:`bottom`}}),` `,p(`code`,{children:`SpiritLocketOfBoreas`})]}),S(T,{children:[p(`code`,{children:`"The Catch"`}),` `,p(P,{sx:{verticalAlign:`bottom`}}),` `,p(`code`,{children:`TheCatch`})]})]})]})}function W(){let{t:e}=d(`statKey_gen`),t=`type StatKey\n  = ${[`hp`,`hp_`,`atk`,`atk_`,`def`,`def_`,`eleMas`,`enerRech_`,`heal_`,`critRate_`,`critDMG_`,`physical_dmg_`,`anemo_dmg_`,`geo_dmg_`,`electro_dmg_`,`hydro_dmg_`,`pyro_dmg_`,`cryo_dmg_`,`dendro_dmg_`].map(t=>`"${t}" //${e(t)}${O(t)}`).join(`
  | `)}`;return S(v,{children:[p(T,{gutterBottom:!0,variant:`h4`,children:`StatKey`}),p(h,{text:t})]})}function G(){let{t:e}=d(`artifactNames_gen`),t=`type ArtifactSetKey\n  = ${[...new Set(l)].sort().map(t=>`"${t}" //${e(`artifactNames_gen:${t}`)}`).join(`
  | `)}`;return S(v,{children:[p(T,{gutterBottom:!0,variant:`h4`,children:`ArtifactSetKey`}),p(h,{text:t})]})}function K(){let{t:e}=d(`charNames_gen`),t=i(),{gender:n}=r(),a=`type CharacterKey\n  = ${[...new Set(E)].sort().map(r=>`"${r}" //${e(`charNames_gen:${o(t.chars.LocationToCharacterKey(r),n)}`)}`).join(`
  | `)}`;return S(v,{children:[p(T,{gutterBottom:!0,variant:`h4`,children:`CharacterKey`}),p(h,{text:a})]})}function q(){let{t:e}=d(`weaponNames_gen`),t=`type WeaponKey\n  = ${[...new Set(b)].sort().map(t=>`"${t}" //${e(`weaponNames_gen:${t}`)}`).join(`
  | `)}`;return S(v,{children:[p(T,{gutterBottom:!0,variant:`h4`,children:`WeaponKey`}),p(h,{text:t})]})}function J(){let{t:e}=d(`material_gen`),n=`type MaterialKey\n  = ${Object.keys(t.material).sort().map(t=>`"${t}" // ${e(`${t}.name`)}`).join(`
  | `)}`;return S(v,{children:[p(T,{gutterBottom:!0,variant:`h4`,children:`MaterialKey`}),S(T,{gutterBottom:!0,children:[`The item names are taken from the english translation, and then converted into`,` `,p(D,{component:A,to:`KeyNaming`,children:p(`code`,{children:`PascalCase`})}),`.`]}),p(h,{text:n})]})}function Y(){return S(f,{sx:{display:`flex`,flexDirection:`column`,gap:2},children:[p(T,{gutterBottom:!0,variant:`h4`,children:`Version History`}),S(x,{children:[p(u,{children:p(T,{children:`Version 1`})}),p(n,{}),p(u,{children:S(T,{children:[`Created general `,p(`code`,{children:`IGOOD`}),` format with character, weapon, artifact fields.`]})})]}),S(x,{children:[p(u,{children:p(T,{children:`Version 2`})}),p(n,{}),p(u,{children:S(T,{children:[`Adds `,p(`code`,{children:`materials`}),` field to `,p(`code`,{children:`IGOOD`}),`. All other fields remain the same. V2 is backwards compatible with V1.`]})})]}),S(x,{children:[p(u,{children:p(T,{children:`Version 3`})}),p(n,{}),p(u,{children:S(T,{children:[`Adds new fields to `,p(`code`,{children:`IArtifact`}),` to represent new in-game properties, store initial rolls for reroll information, and help differentiate between 3 and 4-line starts for 5* artifacts. All other fields remain the same. V3 is backwards compatible with V2.`,p(`br`,{}),`New fields for `,p(`code`,{children:`IArtifact`}),`:`,` `,p(`code`,{children:`totalRolls, astralMark, elixirCrafted, unactivatedSubstats`}),p(`br`,{}),`New field for `,p(`code`,{children:`ISubstat`}),`: `,p(`code`,{children:`initialValue`})]})})]})]})}export{L as default};