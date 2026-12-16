<script lang="ts">
    import { createEventDispatcher } from "svelte"
    import Icon from "../../../helpers/Icon.svelte"
    import MaterialButton from "../../../inputs/MaterialButton.svelte"
    import MaterialCheckbox from "../../../inputs/MaterialCheckbox.svelte"
    import StatusChip from "./StatusChip.svelte"
    import { translateText } from "../../../../utils/language"
    import type { ServiceLead } from "./previewTypes"

    export let services: ServiceLead[] = []
    export let selected: Record<string, boolean> = {}
    export let enabled = true

    const dispatch = createEventDispatcher()

    function isSelected(service: ServiceLead): boolean {
        return selected[service.serviceName] !== false
    }

    function personCountText(count: number): string {
        return count === 1 ? translateText("churchtools.team_person_count_one") : translateText("churchtools.team_person_count", null, [String(count)])
    }

    function initials(name: string): string {
        const parts = name.trim().split(/\s+/).filter(Boolean)
        if (!parts.length) return "?"
        return parts
            .slice(0, 2)
            .map((part) => part[0]?.toUpperCase() || "")
            .join("")
    }
</script>

{#if !enabled}
    <div class="disabled-note">
        <Icon id="info" size={1} white />
        <span>{translateText("churchtools.team_disabled_hint")}</span>
    </div>
{/if}

{#if services.length}
    <p class="hint">{translateText("churchtools.team_hint")}</p>
    <div class="services-list">
        {#each services as service (service.serviceName)}
            {@const checked = enabled && isSelected(service)}
            <div class="service-item" class:excluded={!checked}>
                <div class="service-header">
                    <MaterialCheckbox bare {checked} disabled={!enabled} label={service.serviceName} ariaLabel={service.serviceName} on:change={() => dispatch("toggle", service.serviceName)} />
                    <span class="service-name">{service.serviceName}</span>
                    <StatusChip text={personCountText(service.persons.length)} tone={service.persons.length ? "neutral" : "warning"} icon={service.persons.length ? "people" : "warning"} />
                </div>

                {#if service.persons.length}
                    <div class="persons">
                        {#each service.persons as person (person.fullname)}
                            <div class="person">
                                {#if person.imageUrl}
                                    <img class="avatar" src={person.imageUrl} alt={person.fullname} />
                                {:else}
                                    <span class="avatar avatar-initials">{initials(person.fullname)}</span>
                                {/if}
                                <span class="person-name">{person.fullname}</span>
                                {#if person.imageName}
                                    <span class="person-badge">{person.imageName}</span>
                                {/if}
                            </div>
                        {/each}
                    </div>
                {/if}
            </div>
        {/each}
    </div>

    <div class="batch-actions">
        <MaterialButton variant="text" small disabled={!enabled} on:click={() => dispatch("select-all", true)}>
            <Icon id="check" size={1} />
            {translateText("actions.select_all")}
        </MaterialButton>
        <MaterialButton variant="text" small disabled={!enabled} on:click={() => dispatch("select-all", false)}>
            <Icon id="close" size={1} />
            {translateText("actions.deselect_all")}
        </MaterialButton>
    </div>
{:else}
    <div class="empty-state">
        <Icon id="people" size={2.2} white />
        <p>{translateText("churchtools.team_empty")}</p>
    </div>
{/if}

<style>
    .hint {
        margin: 0 0 4px;
        font-size: 12.5px;
        opacity: 0.62;
    }

    .disabled-note {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-bottom: 8px;
        padding: 8px 10px;
        border-radius: 7px;
        background: var(--primary-darker);
        color: var(--secondary-text);
        font-size: 12.5px;
        opacity: 0.75;
    }

    .services-list {
        display: flex;
        flex-direction: column;
        gap: 6px;
    }

    .service-item {
        padding: 9px 11px;
        border: 1px solid var(--primary-lighter);
        border-radius: 9px;
        background: var(--primary-darker);
        transition:
            border-color 0.12s ease,
            opacity 0.12s ease;
    }

    .service-item:hover {
        border-color: var(--secondary);
    }

    .service-item.excluded {
        opacity: 0.5;
    }

    .service-header {
        display: flex;
        align-items: center;
        gap: 9px;
    }

    .service-name {
        flex: 1;
        min-width: 0;
        font-size: 13.5px;
        font-weight: 550;
        overflow-wrap: anywhere;
    }

    .service-item.excluded .service-name {
        text-decoration: line-through;
    }

    .persons {
        display: flex;
        flex-wrap: wrap;
        gap: 6px 8px;
        margin-top: 8px;
        padding-inline-start: 29px;
    }

    .person {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        padding: 3px 8px 3px 3px;
        border-radius: 999px;
        background: var(--primary);
        font-size: 12.5px;
    }

    .avatar {
        width: 22px;
        height: 22px;
        border-radius: 50%;
        object-fit: cover;
        flex-shrink: 0;
    }

    .avatar-initials {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: var(--primary-lighter);
        color: var(--secondary-text);
        font-size: 9px;
        font-weight: 600;
    }

    .person-name {
        min-width: 0;
        overflow-wrap: anywhere;
    }

    .person-badge {
        padding: 1px 6px;
        border-radius: 999px;
        background: var(--primary-lighter);
        color: var(--secondary-text);
        font-size: 10.5px;
        opacity: 0.7;
    }

    .batch-actions {
        display: flex;
        gap: 4px;
        margin-top: 10px;
        padding-top: 8px;
        border-top: 1px solid var(--primary-lighter);
    }

    .empty-state {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 10px;
        padding: 40px 20px;
        text-align: center;
        opacity: 0.65;
    }

    .empty-state p {
        margin: 0;
    }
</style>
