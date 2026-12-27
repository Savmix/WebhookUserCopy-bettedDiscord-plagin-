/**
 * @name WebhookUserCopy
 * @author CustomDev
 * @version 1.1.0
 * @description Копирует информацию о пользователе или всех участниках роли по настраиваемым шаблонам через бинды и ПКМ-меню.
 */

module.exports = class WebhookUserCopy {
    constructor(meta) {
        this.meta = meta;
        this.defaultSettings = {
            showToast: true,
            contextMenuEnabled: true,
            contextMenuLabel: "Копировать по шаблону",
            contextMenuTemplate: "<:d:1439654786902261870> **{escaped_nick}** {mention}",
            binds: [
                {
                    id: "bind_1",
                    name: "Основной бинд (Боковая кнопка)",
                    template: "<:d:1439654786902261870> **{escaped_nick}** {mention}",
                    triggerType: "mouse",
                    triggerCode: 3,
                    triggerLabel: "Мышь: Боковая (Назад / ID 3)",
                    zones: { roles: true, roleItem: true, memberList: true, chat: true, popout: true }
                }
            ]
        };
        this.settings = this.loadSettings();
    }

    loadSettings() {
        const saved = BdApi.Data.load(this.meta.name, "settings");
        const merged = Object.assign({}, this.defaultSettings, saved);
        if (Array.isArray(merged.binds)) {
            merged.binds.forEach(b => {
                b.zones = Object.assign({ roles: true, roleItem: true, memberList: true, chat: true, popout: true }, b.zones);
            });
        }
        return merged;
    }

    saveSettings() {
        BdApi.Data.save(this.meta.name, "settings", this.settings);
    }

    start() {
        this.UserStore = BdApi.Webpack.getStore("UserStore");
        this.GuildMemberStore = BdApi.Webpack.getStore("GuildMemberStore");
        this.SelectedGuildStore = BdApi.Webpack.getStore("SelectedGuildStore");
        this.GuildRoleStore = BdApi.Webpack.getStore("GuildRoleStore");
        this.handleMouseDown = this.onMouseDown.bind(this);
        this.handleKeyDown = this.onKeyDown.bind(this);
        document.addEventListener("mousedown", this.handleMouseDown, true);
        document.addEventListener("keydown", this.handleKeyDown, true);
        this.patchContextMenus();
    }

    stop() {
        document.removeEventListener("mousedown", this.handleMouseDown, true);
        document.removeEventListener("keydown", this.handleKeyDown, true);
        if (this.unpatchUserContext) this.unpatchUserContext();
        if (this.unpatchRoleContext) this.unpatchRoleContext();
    }

    escapeMarkdown(text) {
        if (!text) return "";
        return text.replace(/([\\*_~`|])/g, "\\$1");
    }

    formatTemplate(template, user, guildId) {
        if (!user) return "";
        const member = guildId ? this.GuildMemberStore?.getMember(guildId, user.id) : null;
        const rawNick = member?.nick || user.globalName || user.username;
        const cleanNick = rawNick.split("|")[0].trim();
        return template
            .replace(/\{escaped_nick\}/g, this.escapeMarkdown(rawNick))
            .replace(/\{nick\}/g, rawNick)
            .replace(/\{clean_nick\}/g, cleanNick)
            .replace(/\{escaped_clean_nick\}/g, this.escapeMarkdown(cleanNick))
            .replace(/\{username\}/g, user.username)
            .replace(/\{id\}/g, user.id)
            .replace(/\{mention\}/g, "<@" + user.id + ">");
    }

    copyText(text, label = "", customToast = null) {
        DiscordNative.clipboard.copy(text);
        if (this.settings.showToast) {
            if (customToast) {
                BdApi.UI.showToast(customToast, { type: "success" });
            } else {
                const prefix = label ? "Скопировано (" + label + "): " : "Скопировано: ";
                BdApi.UI.showToast(prefix + text, { type: "success" });
            }
        }
    }

    copyRoleMembers(roleId, guildId, template, label = "") {
        const gid = guildId || this.SelectedGuildStore?.getGuildId();
        if (!gid || !roleId) return false;
        const members = this.GuildMemberStore?.getMembers(gid) || [];
        const matched = members.filter(m => Array.isArray(m.roles) && m.roles.includes(roleId));
        if (matched.length === 0) {
            BdApi.UI.showToast("У этой роли не найдено загруженных участников (попробуй открыть вкладку Участники у этой роли)", { type: "warning" });
            return true;
        }
        const lines = matched
            .map(m => {
                const user = this.UserStore?.getUser(m.userId);
                if (!user) return null;
                const sortName = (m.nick || user.globalName || user.username).toLowerCase();
                return { sortName, line: this.formatTemplate(template, user, gid) };
            })
            .filter(Boolean)
            .sort((a, b) => a.sortName.localeCompare(b.sortName))
            .map(item => item.line);

        const rolesObj = this.GuildRoleStore?.getRoles?.(gid);
        const roleName = rolesObj?.[roleId]?.name || "Роль";
        this.copyText(lines.join("\n"), label, "Скопировано участников роли «" + roleName + "»: " + lines.length + " чел.");
        return true;
    }

    findTargetFromElement(target) {
        if (!target) return null;
        let zone = "other";
        if (target.closest('[class*="roleMember"]') || target.closest('[class*="memberRow"]') || target.closest('[aria-label*="Участники"]')) {
            zone = "roles";
        } else if (target.closest('[class*="membersWrap"]') || target.closest('[class*="member_"]')) {
            zone = "memberList";
        } else if (target.closest('[class*="message_"]') || target.closest('[class*="chatContent"]')) {
            zone = "chat";
        } else if (target.closest('[class*="userPopout"]') || target.closest('[class*="userProfile"]')) {
            zone = "popout";
        }

        let el = target;
        for (let i = 0; i < 20 && el; i++) {
            const fiber = BdApi.ReactUtils.getInternalInstance(el);
            let curr = fiber;
            for (let j = 0; j < 25 && curr; j++) {
                const props = curr.memoizedProps;
                if (props) {
                    const gid = props.guildId || props.guild?.id || this.SelectedGuildStore?.getGuildId();
                    if (props.user && props.user.id) {
                        return { type: "user", user: props.user, guildId: gid, zone };
                    }
                    if (props.message?.author?.id) {
                        return { type: "user", user: props.message.author, guildId: gid, zone: "chat" };
                    }
                    if (props.userId && typeof props.userId === "string") {
                        const userObj = this.UserStore?.getUser(props.userId);
                        if (userObj) return { type: "user", user: userObj, guildId: gid, zone };
                    }
                    if (props.role && props.role.id && !props.user && !props.userId) {
                        return { type: "role", roleId: props.role.id, guildId: gid, zone: "roleItem" };
                    }
                    if (props.roleId && typeof props.roleId === "string" && !props.user && !props.userId) {
                        return { type: "role", roleId: props.roleId, guildId: gid, zone: "roleItem" };
                    }
                }
                curr = curr.return;
            }
            el = el.parentElement;
        }
        return null;
    }

    triggerBind(type, code, event) {
        if (document.querySelector('[class*="bd-addon-modal"]')) return;
        const matchingBinds = this.settings.binds.filter(b => b.triggerType === type && b.triggerCode === code);
        if (matchingBinds.length === 0) return;
        const hoveredElements = document.querySelectorAll(":hover");
        const target = hoveredElements[hoveredElements.length - 1];
        const found = this.findTargetFromElement(target);
        if (!found) return;

        const activeBind = matchingBinds.find(b => {
            if (found.zone === "roles") return b.zones.roles;
            if (found.zone === "roleItem") return b.zones.roleItem;
            if (found.zone === "memberList") return b.zones.memberList;
            if (found.zone === "chat") return b.zones.chat;
            if (found.zone === "popout") return b.zones.popout;
            return true;
        });
        if (!activeBind) return;

        if (event) {
            event.preventDefault();
            event.stopPropagation();
        }

        if (found.type === "role") {
            this.copyRoleMembers(found.roleId, found.guildId, activeBind.template, activeBind.name);
        } else if (found.type === "user" && found.user) {
            const result = this.formatTemplate(activeBind.template, found.user, found.guildId);
            this.copyText(result, activeBind.name);
        }
    }

    onMouseDown(e) {
        if (e.button === 0) return;
        this.triggerBind("mouse", e.button, e);
    }

    onKeyDown(e) {
        if (["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName) || document.activeElement?.isContentEditable) return;
        this.triggerBind("key", e.code, e);
    }

    patchContextMenus() {
        this.unpatchUserContext = BdApi.ContextMenu.patch("user-context", (tree, props) => {
            if (!this.settings.contextMenuEnabled || !props.user) return;
            const item = BdApi.ContextMenu.buildItem({
                type: "text",
                id: "webhook-user-copy-item",
                label: this.settings.contextMenuLabel || "Копировать по шаблону",
                action: () => {
                    const guildId = props.guildId || this.SelectedGuildStore?.getGuildId();
                    const text = this.formatTemplate(this.settings.contextMenuTemplate, props.user, guildId);
                    this.copyText(text, "ПКМ");
                }
            });
            tree.props.children.push(BdApi.ContextMenu.buildItem({ type: "separator" }), item);
});
this.unpatchRoleContext = BdApi.ContextMenu.patch("role-context", (tree, props) => {
const roleId = props.role?.id || props.roleId;
if (!this.settings.contextMenuEnabled || !roleId) return;
const item = BdApi.ContextMenu.buildItem({
type: "text",
id: "webhook-role-copy-item",
label: "Копировать всех участников роли",
action: () => {
const guildId = props.guildId || this.SelectedGuildStore?.getGuildId();
this.copyRoleMembers(roleId, guildId, this.settings.contextMenuTemplate, "ПКМ Роль");
}
});
tree.props.children.push(BdApi.ContextMenu.buildItem({ type: "separator" }), item);
});
}
el(tag, styles, text) {
const node = document.createElement(tag);
if (styles) node.style.cssText = styles;
if (text !== undefined) node.textContent = text;
return node;
}
getSettingsPanel() {
const panel = this.el("div", "color: var(--text-normal); padding: 10px; display: flex; flex-direction: column; gap: 16px;");
const render = () => {
panel.innerHTML = "";
const helpBox = this.el("div", "background: var(--background-secondary); padding: 12px; border-radius: 8px; border: 1px solid var(--background-modifier-accent);");
helpBox.appendChild(this.el("div", "font-weight: 700; margin-bottom: 6px; font-size: 15px;", "Доступные переменные для шаблонов:"));
const hints = [
["{escaped_nick}", "Отображаемый ник с экранированием _ и * (рекомендуется для жирного текста)"],
["{nick}", "Обычный отображаемый ник на сервере или глобальный"],
["{clean_nick}", "Ник с обрезкой всего после символа |"],
["{escaped_clean_nick}", "Обрезанный ник после | + экранирование разметки"],
["{username}", "Оригинальный юзернейм (логин)"],
["{id}", "Цифровой ID пользователя"],
["{mention}", "Готовое упоминание вида <@ID>"]
];
hints.forEach(([code, desc]) => {
const row = this.el("div", "font-size: 13px; line-height: 1.6; color: var(--text-muted);");
const codeEl = this.el("code", "background: var(--background-tertiary); padding: 2px 4px; border-radius: 3px; color: var(--text-normal);", code);
row.appendChild(codeEl);
row.appendChild(document.createTextNode(" — " + desc));
helpBox.appendChild(row);
});
panel.appendChild(helpBox);
const generalBox = this.el("div", "background: var(--background-secondary); padding: 12px; border-radius: 8px; display: flex; flex-direction: column; gap: 10px;");
generalBox.appendChild(this.el("div", "font-weight: 700; font-size: 15px;", "Настройки ПКМ-меню и уведомлений"));
generalBox.appendChild(this.createCheckbox("Показывать всплывающее уведомление при копировании", this.settings.showToast, v => { this.settings.showToast = v; this.saveSettings(); }));
generalBox.appendChild(this.createCheckbox("Добавить пункты в контекстное меню (ПКМ по игроку и по роли)", this.settings.contextMenuEnabled, v => { this.settings.contextMenuEnabled = v; this.saveSettings(); }));
generalBox.appendChild(this.createTextInput("Шаблон для ПКМ-меню:", this.settings.contextMenuTemplate, v => { this.settings.contextMenuTemplate = v; this.saveSettings(); }));
panel.appendChild(generalBox);
const bindsHeader = this.el("div", "display: flex; justify-content: space-between; align-items: center;");
bindsHeader.appendChild(this.el("div", "font-weight: 700; font-size: 16px;", "Настройка биндов по наведению (" + this.settings.binds.length + ")"));
const addBtn = this.el("button", "background: var(--brand-experiment); color: #fff; border: none; padding: 8px 14px; border-radius: 5px; cursor: pointer; font-weight: 600;", "+ Добавить бинд");
addBtn.onclick = () => {
this.settings.binds.push({
id: "bind_" + Date.now(),
name: "Бинд #" + (this.settings.binds.length + 1),
template: "<:d:1439654786902261870> {escaped_nick} {mention}",
triggerType: "mouse",
triggerCode: 4,
triggerLabel: "Мышь: Боковая (Вперёд / ID 4)",
zones: { roles: true, roleItem: true, memberList: true, chat: true, popout: true }
});
this.saveSettings();
render();
};
bindsHeader.appendChild(addBtn);
panel.appendChild(bindsHeader);
this.settings.binds.forEach((bind, index) => {
const card = this.el("div", "background: var(--background-secondary); padding: 14px; border-radius: 8px; border: 1px solid var(--background-modifier-accent); display: flex; flex-direction: column; gap: 10px;");
const topRow = this.el("div", "display: flex; justify-content: space-between; align-items: center;");
const nameInput = this.el("input", "background: var(--input-background); color: var(--text-normal); border: 1px solid var(--background-tertiary); padding: 5px 8px; border-radius: 4px; font-weight: 600;");
nameInput.value = bind.name;
nameInput.onchange = e => { bind.name = e.target.value; this.saveSettings(); };
topRow.appendChild(nameInput);
const delBtn = this.el("button", "background: var(--status-danger); color: #fff; border: none; padding: 5px 10px; border-radius: 4px; cursor: pointer;", "Удалить");
delBtn.onclick = () => { this.settings.binds.splice(index, 1); this.saveSettings(); render(); };
topRow.appendChild(delBtn);
card.appendChild(topRow);
const bindRow = this.el("div", "display: flex; align-items: center; gap: 10px; flex-wrap: wrap;");
const bindBtn = this.el("button", "background: var(--background-tertiary); color: var(--text-normal); border: 1px solid var(--brand-experiment); padding: 6px 12px; border-radius: 4px; cursor: pointer;", "Кнопка: " + bind.triggerLabel);
bindBtn.onclick = () => {
bindBtn.textContent = "Нажмите нужную кнопку мыши или клавишу...";
bindBtn.style.background = "var(--brand-experiment)";
bindBtn.style.color = "#fff";
const cleanup = () => {
window.removeEventListener("mousedown", onMouseCapture, true);
window.removeEventListener("keydown", onKeyCapture, true);
};
const onMouseCapture = ev => {
if (ev.button === 0) return;
ev.preventDefault();
ev.stopPropagation();
const names = { 1: "Колёсико (ID 1)", 2: "ПКМ (ID 2)", 3: "Боковая Назад (ID 3)", 4: "Боковая Вперёд (ID 4)" };
bind.triggerType = "mouse";
bind.triggerCode = ev.button;
bind.triggerLabel = "Мышь: " + (names[ev.button] || "Кнопка ID " + ev.button);
this.saveSettings();
cleanup();
render();
};
const onKeyCapture = ev => {
ev.preventDefault();
ev.stopPropagation();
bind.triggerType = "key";
bind.triggerCode = ev.code;
bind.triggerLabel = "Клавиша: " + ev.code;
this.saveSettings();
cleanup();
render();
};
window.addEventListener("mousedown", onMouseCapture, true);
window.addEventListener("keydown", onKeyCapture, true);
};
bindRow.appendChild(bindBtn);
bindRow.appendChild(this.el("span", "font-size: 12px; color: var(--text-muted);", "(Подсказка: Боковая Назад = ID 3, Боковая Вперёд = ID 4, Колёсико = ID 1)"));
card.appendChild(bindRow);
card.appendChild(this.createTextInput("Код шаблона:", bind.template, v => { bind.template = v; this.saveSettings(); }));
card.appendChild(this.el("div", "font-size: 13px; font-weight: 600;", "Где работает этот бинд:"));
const zonesGrid = this.el("div", "display: grid; grid-template-columns: 1fr 1fr; gap: 6px;");
zonesGrid.appendChild(this.createCheckbox("На игрока внутри списка роли", bind.zones.roles, v => { bind.zones.roles = v; this.saveSettings(); }));
zonesGrid.appendChild(this.createCheckbox("На саму роль в настройках (весь список)", bind.zones.roleItem, v => { bind.zones.roleItem = v; this.saveSettings(); }));
zonesGrid.appendChild(this.createCheckbox("В списке участников справа", bind.zones.memberList, v => { bind.zones.memberList = v; this.saveSettings(); }));
zonesGrid.appendChild(this.createCheckbox("В чате (сообщения / ники)", bind.zones.chat, v => { bind.zones.chat = v; this.saveSettings(); }));
zonesGrid.appendChild(this.createCheckbox("Во всплывающем профиле", bind.zones.popout, v => { bind.zones.popout = v; this.saveSettings(); }));
card.appendChild(zonesGrid);
panel.appendChild(card);
});
};
render();
return panel;
}
createCheckbox(labelText, checked, onChange) {
const label = this.el("label", "display: flex; align-items: center; gap: 8px; font-size: 13px; cursor: pointer;");
const cb = document.createElement("input");
cb.type = "checkbox";
cb.checked = checked;
cb.onchange = e => onChange(e.target.checked);
label.appendChild(cb);
label.appendChild(document.createTextNode(labelText));
return label;
}
createTextInput(labelText, value, onChange) {
const wrap = this.el("div", "display: flex; flex-direction: column; gap: 4px;");
wrap.appendChild(this.el("span", "font-size: 13px; color: var(--text-muted);", labelText));
const input = this.el("input", "background: var(--input-background); color: var(--text-normal); border: 1px solid var(--background-tertiary); padding: 7px 10px; border-radius: 4px; font-family: monospace;");
input.type = "text";
input.value = value;
input.oninput = e => onChange(e.target.value);
wrap.appendChild(input);
return wrap;
}
};