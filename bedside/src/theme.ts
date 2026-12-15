type Theme = "light" | "dark";
const key = "painsense.theme";
function initialTheme(): Theme {
  try { const raw=localStorage.getItem(key); const parsed=raw?JSON.parse(raw):null; if(parsed==="light"||parsed==="dark")return parsed; } catch {}
  return matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";
}
let theme=initialTheme();
const controls=Array.from(document.querySelectorAll<HTMLButtonElement>("[data-theme-toggle]"));
function apply(){
  document.documentElement.classList.toggle("dark",theme==="dark");
  document.documentElement.classList.toggle("light",theme==="light");
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content",theme==="dark"?"#141326":"#f5f4fa");
  for(const button of controls){
    button.setAttribute("aria-label",theme==="dark"?"Switch to light theme":"Switch to dark theme");
    const label=button.querySelector("[data-theme-label]"); if(label)label.textContent=theme==="dark"?"Light mode":"Dark mode";
    const icon=button.querySelector("[data-theme-icon]");
    if(icon)icon.innerHTML=theme==="dark"?'<svg viewBox="0 0 24 24" width="19" height="19" stroke="currentColor" fill="none" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></svg>':'<svg viewBox="0 0 24 24" width="19" height="19" stroke="currentColor" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M21 13a9 9 0 1 1-10-10 7 7 0 0 0 10 10Z"/></svg>';
  }
}
for(const button of controls)button.addEventListener("click",()=>{theme=theme==="dark"?"light":"dark";try{localStorage.setItem(key,JSON.stringify(theme));}catch{}apply();});
apply();
