-- BWO Vibe : reçoit dans Studio le code écrit par l'app. Installé et mis à jour par l'app.
local ChangeHistoryService = game:GetService("ChangeHistoryService")
local HttpService = game:GetService("HttpService")
local RunService = game:GetService("RunService")
local ScriptEditorService = game:GetService("ScriptEditorService")
local SerializationService = game:GetService("SerializationService")

if RunService:IsRunning() then
	return
end

local URL = "http://localhost:__PORT__"
local MARK = "BwoModele" -- which version of a model file an instance came from

local problems = {}

local function request(route, body)
	local ok, res = pcall(HttpService.RequestAsync, HttpService, {
		Url = URL .. route,
		Method = if body then "POST" else "GET",
		Headers = if body then { ["Content-Type"] = "application/json" } else nil,
		Body = if body then HttpService:JSONEncode(body) else nil,
	})
	return if ok and res.Success then res.Body else nil
end

local MAKE = {
	Color3 = Color3.new,
	Color3uint8 = Color3.fromRGB,
	Vector2 = Vector2.new,
	Vector3 = Vector3.new,
	UDim = UDim.new,
	NumberRange = NumberRange.new,
	CFrame = CFrame.new,
	UDim2 = function(x, y)
		return UDim2.new(x[1], x[2], y[1], y[2])
	end,
}

-- A JSON value, as the type the property already has or the one it names: { "Color3": [1, 0, 0] }.
local function decode(current, value)
	local kind = typeof(current)
	if type(value) == "table" and #value == 0 then
		kind, value = next(value)
	end
	if kind == "EnumItem" and type(value) == "string" then
		return current.EnumType[value]
	elseif kind == "BrickColor" then
		return BrickColor.new(value)
	elseif type(value) ~= "table" then
		return value
	elseif value.position then
		local p, o = value.position, value.orientation
		return CFrame.new(p[1], p[2], p[3], o[1][1], o[1][2], o[1][3], o[2][1], o[2][2], o[2][3], o[3][1], o[3][2], o[3][3])
	end
	return MAKE[kind](table.unpack(value))
end

local function set(inst, name, value)
	if name == "Source" then
		if inst.Source ~= value then
			ScriptEditorService:UpdateSourceAsync(inst, function()
				return value
			end)
		end
	elseif name == "Tags" then
		for _, tag in value do
			inst:AddTag(tag)
		end
	elseif name ~= "Name" and name ~= "Parent" then
		local current = inst[name]
		local wanted = decode(current, value)
		if current ~= wanted then
			inst[name] = wanted
		end
	end
end

local function load(model)
	local body = request("/model/" .. model)
	local made = SerializationService:DeserializeInstancesAsync(buffer.fromstring(body or error("modèle non reçu")))
	if #made ~= 1 then
		error("le fichier doit contenir un seul objet à sa racine")
	end
	return made[1]
end

-- The instance that already stands for this node; taken out of `free`, which ends up with the unknown ones.
local function find(node, parent, free)
	if parent == game then
		return game:GetService(node.className)
	end
	for i, inst in free do
		if inst.Name == node.name and (node.model or inst.ClassName == node.className) then
			return table.remove(free, i)
		end
	end
	return nil
end

local function childrenOf(inst)
	return if inst == game then {} else inst:GetChildren()
end

-- What applying `node` for the first time would erase from the place. `known`: it was filled from these files before, only what they do not have counts.
local function losses(node, inst, known, list)
	local source = node.properties and node.properties.Source
	if node.model then
		if inst:GetAttribute(MARK) ~= node.model then
			if not known then
				table.insert(list, inst:GetFullName())
			end
			return
		end
	elseif not known and source and inst.Source ~= source and inst.Source ~= "" then
		table.insert(list, inst:GetFullName())
	end
	local free = childrenOf(inst)
	for _, child in node.children or {} do
		local found = find(child, inst, free)
		if found then
			losses(child, found, known, list)
		end
	end
	if not node.keep and not node.model then
		for _, unknown in free do
			if unknown.Archivable then
				table.insert(list, unknown:GetFullName())
			end
		end
	end
end

-- Parent = nil and not Destroy: Studio can then undo it.
local function remove(state)
	if state.made or not state.node.keep then
		pcall(function()
			state.inst.Parent = nil
		end)
		return
	end
	for _, child in state.children do
		remove(child)
	end
end

-- Brings one node into Studio. `old` is what this function returned for it last time, `inst` the instance found on the first time.
local function apply(node, parent, old, inst)
	if old then
		if old.node.hash == node.hash then
			return old
		end
		inst = old.inst
		if parent and inst.Parent ~= parent then -- deleted in Studio
			old, inst = nil, nil
		end
	end
	local made = false
	if node.model then
		if not inst or inst:GetAttribute(MARK) ~= node.model then
			local model = load(node.model)
			model:SetAttribute(MARK, node.model)
			if inst then
				inst.Parent = nil
			end
			old, inst, made = nil, model, true
		end
	elseif not inst then
		inst, made = Instance.new(node.className), true
	end
	if made then
		inst.Name = node.name
	end

	for name, value in node.properties or {} do
		if not pcall(set, inst, name, value) then
			table.insert(problems, node.name .. "." .. name)
		end
	end
	for name, value in node.attributes or {} do
		if not pcall(function()
			inst:SetAttribute(name, decode(nil, value))
		end) then
			table.insert(problems, node.name .. "." .. name)
		end
	end

	local free = if old then {} else childrenOf(inst)
	local children, count = {}, {}
	for _, child in node.children or {} do
		local key = child.name .. "\0" .. (child.className or "")
		count[key] = (count[key] or 0) + 1
		key ..= "\0" .. count[key]
		local before = old and old.children[key]
		local ok, state = pcall(function()
			return apply(child, inst, before, if old then nil else find(child, inst, free))
		end)
		if not ok then
			table.insert(problems, child.name .. " : " .. tostring(state))
		end
		children[key] = if ok then state else before
	end
	if old then
		for key, state in old.children do
			if not children[key] then
				remove(state)
			end
		end
	elseif not node.keep and not node.model then
		for _, unknown in free do
			if unknown.Archivable then
				unknown.Parent = nil
			end
		end
	end

	if made then
		inst.Parent = parent
	end
	return { node = node, inst = inst, made = made or (old ~= nil and old.made), children = children }
end

local alive = true
plugin.Unloading:Connect(function()
	alive = false
end)

local window = HttpService:GenerateGUID(false)
local old, project, ask
while alive do
	local body = request("/sync", {
		window = window,
		placeId = game.PlaceId,
		name = game.Name,
		project = project,
		seen = old and old.node.hash,
		ask = ask,
		problems = problems,
	})
	local res = body and HttpService:JSONDecode(body)
	if not res or not res.project then
		task.wait(res and res.wait or 3)
	elseif res.tree then
		if res.project ~= project then
			old, project = nil, res.project
		end
		ask = nil
		if not old and not res.agreed then
			local list = {}
			losses(res.tree, game, res.known, list)
			if #list > 0 then
				ask = { count = #list, names = table.move(list, 1, math.min(#list, 30), 1, {}) }
			end
		end
		if not ask and alive then
			problems = {}
			local recording = ChangeHistoryService:TryBeginRecording("BWO Vibe : code")
			local ok, state = pcall(apply, res.tree, nil, old, game)
			if ok then
				old = state
			else
				table.insert(problems, tostring(state))
				task.wait(3)
			end
			if recording then
				ChangeHistoryService:FinishRecording(recording, Enum.FinishRecordingOperation.Commit)
			end
		end
	end
end
