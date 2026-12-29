import { mount } from "svelte"
import App from "./App.svelte"

const app = mount(App, {
    intro: false,
    target: document.body,
    props: {}
})

export default app
