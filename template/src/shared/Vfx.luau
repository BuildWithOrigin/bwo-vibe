--!strict
-- Joue un effet décrit par un fichier de src/shared/vfx (même format que l'aperçu de BWO Vibe).
-- Vfx.play(require(Shared.vfx.Explosion), part.CFrame) ; côté client, pour ne pas charger le serveur.
local Debris = game:GetService("Debris")
local Workspace = game:GetService("Workspace")

local Vfx = {}

local function range(v: any, default: number): NumberRange
	if type(v) == "number" then
		return NumberRange.new(v)
	end
	return if v then NumberRange.new(v[1], v[2] or v[1]) else NumberRange.new(default)
end

-- Roblox refuse une séquence qui ne va pas de 0 à 1.
local function whole(keys: any): any
	local first, last = keys[1], keys[#keys]
	local all = table.clone(keys)
	if first[1] > 0 then
		table.insert(all, 1, { 0, first[2], first[3] })
	end
	if last[1] < 1 then
		table.insert(all, { 1, last[2], last[3] })
	end
	return all
end

local function numbers(keys: any, default: number): NumberSequence
	if type(keys) ~= "table" or #keys == 0 then
		return NumberSequence.new(if type(keys) == "number" then keys else default)
	end
	local points = {}
	for _, key in whole(keys) do
		table.insert(points, NumberSequenceKeypoint.new(key[1], key[2], key[3] or 0))
	end
	return NumberSequence.new(points)
end

local function colors(keys: any): ColorSequence
	if type(keys) ~= "table" or #keys == 0 then
		return ColorSequence.new(Color3.new(1, 1, 1))
	end
	local points = {}
	for _, key in whole(keys) do
		table.insert(points, ColorSequenceKeypoint.new(key[1], Color3.fromRGB(key[2][1], key[2][2], key[2][3])))
	end
	return ColorSequence.new(points)
end

local function vector(v: any): Vector3
	return if v then Vector3.new(v[1], v[2], v[3]) else Vector3.zero
end

--- Joue l'effet à cet endroit. Renvoie une fonction qui l'arrête (utile s'il tourne en boucle).
function Vfx.play(effect: any, where: CFrame, parent: Instance?): () -> ()
	local anchor = Instance.new("Part")
	anchor.Name = "Vfx"
	anchor.Anchored = true
	anchor.CanCollide = false
	anchor.CanQuery = false
	anchor.CanTouch = false
	anchor.Transparency = 1
	anchor.Size = Vector3.one * 0.1
	anchor.CFrame = where

	local longest = 0
	local running = true
	local emitters: { ParticleEmitter } = {}
	for _, spec in effect.emitters or {} do
		local attachment = Instance.new("Attachment")
		attachment.Position = vector(spec.Offset)
		attachment.Parent = anchor

		local emitter = Instance.new("ParticleEmitter")
		emitter.Name = spec.name or "Particules"
		emitter.Enabled = false
		if spec.texture then
			emitter.Texture = spec.texture
		end
		emitter.Rate = spec.Rate or 0
		emitter.Lifetime = range(spec.Lifetime, 1)
		emitter.Speed = range(spec.Speed, 5)
		emitter.Rotation = range(spec.Rotation, 0)
		emitter.RotSpeed = range(spec.RotSpeed, 0)
		emitter.SpreadAngle = if spec.SpreadAngle
			then Vector2.new(spec.SpreadAngle[1], spec.SpreadAngle[2])
			else Vector2.zero
		emitter.EmissionDirection = (Enum.NormalId :: any)[spec.EmissionDirection or "Top"]
		emitter.Size = numbers(spec.Size, 1)
		emitter.Transparency = numbers(spec.Transparency, 0)
		emitter.Color = colors(spec.Color)
		emitter.Acceleration = vector(spec.Acceleration)
		emitter.Drag = spec.Drag or 0
		emitter.LightEmission = spec.LightEmission or 0
		emitter.Brightness = spec.Brightness or 1
		emitter.Parent = attachment
		table.insert(emitters, emitter)

		local delay = spec.Delay or 0
		local duration = spec.Duration or effect.duration or 1
		longest = math.max(longest, delay + (if (spec.Rate or 0) > 0 then duration else 0) + emitter.Lifetime.Max)

		local cycle = effect.duration or 1
		-- En boucle, une émission s'arrête au plus tard à la fin du cycle, comme dans l'aperçu.
		local on = if effect.loop then math.clamp(duration, 0, math.max(0, cycle - delay)) else duration
		task.spawn(function()
			local start = os.clock()
			repeat
				task.wait(math.max(0, start + delay - os.clock()))
				if not running then
					return
				end
				if spec.Burst then
					emitter:Emit(spec.Burst)
				end
				emitter.Enabled = emitter.Rate > 0
				task.wait(math.max(0, start + delay + on - os.clock()))
				if not effect.loop or delay > 0 or on < cycle then
					emitter.Enabled = false
				end
				-- Après un gel du jeu, repart de maintenant au lieu de rejouer les cycles manqués.
				start = math.max(start + cycle, os.clock() - delay)
			until not (effect.loop and running)
		end)
	end

	for _, spec in effect.lights or {} do
		local light = Instance.new("PointLight")
		if spec.Color then
			light.Color = Color3.fromRGB(spec.Color[1], spec.Color[2], spec.Color[3])
		end
		light.Brightness = spec.Brightness or 1
		light.Range = spec.Range or 8
		light.Parent = anchor
		if not effect.loop then
			task.delay(spec.Duration or effect.duration or 1, light.Destroy, light)
		end
	end

	anchor.Parent = parent or Workspace

	local function stop()
		if not running then
			return
		end
		running = false
		for _, emitter in emitters do
			emitter.Enabled = false
		end
		if effect.loop then
			for _, child in anchor:GetChildren() do
				if child:IsA("PointLight") then
					child.Enabled = false
				end
			end
		end
		Debris:AddItem(anchor, longest)
	end
	if not effect.loop then
		task.delay(math.max(effect.duration or 1, longest), stop)
	end
	return stop
end

return Vfx
