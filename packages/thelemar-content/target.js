const SCENES_REF = "https://raw.githubusercontent.com/TheGiddyLimit/plutonium-scenes/main/test/schema/shared.json";
const SCENES_REVISION = "52c8c8538b721044a7445ac8eee7414800cea7fc";

export const BREW_TARGET = Object.freeze({
	id: "5etools-utils@0.16.43/schema/brew/homebrew.json",
	packageVersion: "0.16.43",
	schemaVersion: "1.14.1",
	brewSha256: "d0f59d17ce4bb0a4199d9a0dcde3410575663b9df5623429c86fdb76252d6fc4",
	scenesRef: SCENES_REF,
	scenesUrl: SCENES_REF.replace("/main/", `/${SCENES_REVISION}/`),
	scenesSha256: "67dc3712f36630c92abbd294503654543d06b4b4029312eb4e4c5f4834c4762a",
});
