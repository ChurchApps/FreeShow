<script lang="ts">
    import { onDestroy } from "svelte"
    import { outputs, selected, theme, themes } from "../../../stores"
    import { translateText } from "../../../utils/language"
    import { updateThemeValues } from "../../../utils/updateSettings"
    import { clone } from "../../helpers/array"
    import { history } from "../../helpers/history"
    import Title from "../../input/Title.svelte"
    import MaterialColorInput from "../../inputs/MaterialColorInput.svelte"
    import MaterialDropdown from "../../inputs/MaterialDropdown.svelte"
    import MaterialFontDropdown from "../../inputs/MaterialFontDropdown.svelte"
    import MaterialNumberInput from "../../inputs/MaterialNumberInput.svelte"
    import InputRow from "../../input/InputRow.svelte"

    const colors: string[] = [
        "primary",
        "primary-lighter",
        "primary-darker",
        "primary-darkest",
        "secondary",
        "text",
        "secondary-text"
        // "textInvert",
        // "secondary-opacity",
        // "hover",
        // "focus",
    ]

    $: ui = $themes[$theme]?.ui || {}
    $: scheme = ui.scheme || "auto"
    $: schemeOptions = [
        { label: translateText("theme.scheme_auto"), value: "auto" },
        { label: translateText("theme.scheme_dark"), value: "dark" },
        { label: translateText("theme.scheme_light"), value: "light" }
    ]
    $: densityOptions = [
        { label: translateText("theme.density_comfortable"), value: "comfortable" },
        { label: translateText("theme.density_compact"), value: "compact" }
    ]
    $: densityValue = ui.density || "comfortable"
    $: radius = ui.radius ?? 7

    const unsubscribe = theme.subscribe((a: string) => {
        if (!$themes[a]) return
        updateThemeValues($themes[a])
    })
    onDestroy(unsubscribe)

    function updateTheme(e: any, id: null | string, key = "colors") {
        let value: any = e?.target?.value ?? e

        let themeId = $selected.data[0]?.id || $theme

        if (themeId === "default") {
            if (value === "" || value === null || value === undefined) return

            // duplicate
            let thisTheme = clone($themes[themeId])
            let data: any = {
                ...thisTheme,
                default: false,
                name: (key === "name" ? value : thisTheme.name) + " 2"
            }
            if (key === "name") {
                // the name is already set above
            } else if (id) {
                data[key] = { ...thisTheme[key], [id]: value }
            } else {
                data[key] = value
            }

            history({ id: "UPDATE", newData: { data }, location: { page: "settings", id: "settings_theme" } })
            updateThemeValues(data)
        } else {
            history({ id: "UPDATE", newData: { key, subkey: id, data: value }, oldData: { id: themeId }, location: { page: "settings", id: "settings_theme", override: "theme#" + themeId + "." + id } })

            setTimeout(() => {
                updateThemeValues($themes[themeId])
            }, 20)
        }

        // update output outline color if just one output
        if (key !== "colors" || id !== "secondary") return

        let colorKeys = Object.keys($outputs)
        if (colorKeys.length !== 1) return

        outputs.update((a) => {
            a[colorKeys[0]].color = value
            return a
        })
    }
</script>

<InputRow>
    <MaterialFontDropdown label="settings.font_family" style="flex: 1;" value={$theme === "default" ? "" : $themes[$theme]?.font?.family || ""} on:change={(e) => updateTheme(e.detail || "", "family", "font")} allowEmpty />
    <MaterialNumberInput label="settings.font_size" style="max-width: 120px;" value={Number(($themes[$theme]?.font?.size || "1em").replace("em", "") ?? 1) * 10} min={5} max={20} on:change={(e) => updateTheme(e.detail / 10 + "em", "size", "font")} />
</InputRow>

<Title label="theme.interface" icon="settings" />

<InputRow>
    <MaterialDropdown label="theme.scheme" value={scheme} options={schemeOptions} on:change={(e) => updateTheme(e.detail === "auto" ? "" : e.detail, "scheme", "ui")} />
    <MaterialDropdown label="theme.density" value={densityValue} options={densityOptions} on:change={(e) => updateTheme(e.detail, "density", "ui")} />
    <MaterialNumberInput label="theme.radius" value={radius} min={0} max={16} on:change={(e) => updateTheme(e.detail, "radius", "ui")} />
</InputRow>

<Title label="theme.state_colors" icon="color" />

<div class="colors">
    <MaterialColorInput label="theme.live" value={ui.live || "#e5484d"} on:change={(e) => updateTheme(e.detail, "live", "ui")} />
    <MaterialColorInput label="theme.standby" value={ui.standby || "#e5a13a"} on:change={(e) => updateTheme(e.detail, "standby", "ui")} />
    <MaterialColorInput label="theme.danger" value={ui.danger || "#d92d4b"} on:change={(e) => updateTheme(e.detail, "danger", "ui")} />
</div>

<Title label="settings.colors" icon="color" />

<div class="colors">
    {#each colors as color}
        <MaterialColorInput label={"theme." + color} value={$themes[$theme]?.colors?.[color] || ""} on:change={(e) => updateTheme(e.detail, color)} />
    {/each}
</div>

<style>
    .colors {
        display: flex;
        flex-direction: column;
    }
</style>
