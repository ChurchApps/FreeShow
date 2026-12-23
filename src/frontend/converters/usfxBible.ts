import { uid } from "uid"
import { formatToFileName } from "../components/helpers/show"
import { scriptures, scripturesCache } from "../stores"
import { setActiveScripture } from "./bible"
import { usfxToBible } from "./usfxParser"

export function convertUSFXBible(data: any[]) {
    for (const bible of data) {
        const obj = usfxToBible(bible.content)
        if (!obj.name) obj.name = (bible.name || "").replace(/_usfx$/i, "")
        obj.name = formatToFileName(obj.name)

        const id = uid()
        scripturesCache.update((a) => {
            a[id] = obj
            return a
        })

        scriptures.update((a) => {
            a[id] = { name: obj.name, id }
            return a
        })

        setActiveScripture(id)
    }
}
