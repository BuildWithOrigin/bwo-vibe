--!strict
-- Charge chaque module de ce dossier et appelle son start().
for _, module in script:GetChildren() do
	if module:IsA("ModuleScript") then
		local system = (require :: any)(module)
		if type(system) == "table" and system.start then
			task.spawn(system.start)
		end
	end
end
