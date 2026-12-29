## Editor dock for the Forge by three.ws bridge: an API key box, a prompt
## box, a Generate button, and a status label. Builds the UI in code (no
## .tscn) so the whole addon is plain-text GDScript. The key is kept in this
## machine's EditorSettings, never in the project.
@tool
extends EditorPlugin

var _client: ThreeWsClient
var _dock: Control
var _prompt_edit: LineEdit
var _api_key_edit: LineEdit

const API_KEY_SETTING := "three_ws/forge_bridge/api_key"
const API_KEYS_URL := "https://three.ws/dashboard/api-keys"
var _status_label: Label
var _generate_button: Button

func _enter_tree() -> void:
	_client = ThreeWsClient.new()
	_client.name = "ThreeWsClient"
	_client.api_key = _load_api_key()
	add_child(_client)

	_dock = _build_dock()
	add_control_to_dock(EditorPlugin.DOCK_SLOT_RIGHT_UL, _dock)

func _exit_tree() -> void:
	if _dock:
		remove_control_from_docks(_dock)
		_dock.queue_free()
	if _client:
		_client.queue_free()

func _build_dock() -> Control:
	var panel := VBoxContainer.new()
	panel.name = "Forge by three.ws"

	var title := Label.new()
	title.text = "Forge by three.ws"
	panel.add_child(title)

	_api_key_edit = LineEdit.new()
	_api_key_edit.placeholder_text = "three.ws API key"
	_api_key_edit.secret = true
	_api_key_edit.text = _client.api_key
	_api_key_edit.text_changed.connect(_on_api_key_changed)
	panel.add_child(_api_key_edit)

	var key_link := LinkButton.new()
	key_link.text = "Get a free API key"
	key_link.uri = API_KEYS_URL
	panel.add_child(key_link)

	_prompt_edit = LineEdit.new()
	_prompt_edit.placeholder_text = "a weathered lighthouse"
	panel.add_child(_prompt_edit)

	_generate_button = Button.new()
	_generate_button.text = "Generate and import"
	_generate_button.pressed.connect(_on_generate_pressed)
	panel.add_child(_generate_button)

	_status_label = Label.new()
	_status_label.text = "Idle."
	_status_label.autowrap_mode = TextServer.AUTOWRAP_WORD
	panel.add_child(_status_label)

	return panel

func _load_api_key() -> String:
	var settings := EditorInterface.get_editor_settings()
	if settings.has_setting(API_KEY_SETTING):
		return str(settings.get_setting(API_KEY_SETTING)).strip_edges()
	return ""

func _on_api_key_changed(text: String) -> void:
	var key := text.strip_edges()
	_client.api_key = key
	EditorInterface.get_editor_settings().set_setting(API_KEY_SETTING, key)

func _on_generate_pressed() -> void:
	if _client.api_key == "":
		_status_label.text = "Paste a three.ws API key first. A free account gives you one at %s" % API_KEYS_URL
		return
	var prompt := _prompt_edit.text.strip_edges()
	if prompt == "":
		_status_label.text = "Type a prompt first."
		return
	_generate_button.disabled = true
	await _run_generation(prompt)
	_generate_button.disabled = false

func _run_generation(prompt: String) -> void:
	_status_label.text = "Submitting..."
	var submitted := await _client.submit_text(prompt)
	if not submitted.ok:
		_status_label.text = "Submit failed: %s" % submitted.error
		return

	var glb_url: String = submitted.glb_url
	if glb_url == "":
		_status_label.text = "Generating (%s)..." % submitted.get("backend", "")
		var finished := await _client.wait_for_glb(submitted.job_id)
		if not finished.ok:
			_status_label.text = "Generation failed: %s" % finished.error
			return
		glb_url = finished.glb_url

	_status_label.text = "Downloading..."
	var dest := "user://three_ws_forge_tmp.glb"
	var downloaded := await _client.download_glb(glb_url, dest)
	if not downloaded.ok:
		_status_label.text = "Download failed: %s" % downloaded.error
		return

	var root := ThreeWsForgeImporter.import_glb(ProjectSettings.globalize_path(dest))
	if root == null:
		_status_label.text = "Import failed: GLTFDocument could not read the downloaded file."
		return

	var edited_scene := EditorInterface.get_edited_scene_root()
	if edited_scene:
		edited_scene.add_child(root)
		root.owner = edited_scene

	_status_label.text = "Imported (%d bytes)." % downloaded.bytes
