// Copyright 2026 nirholas. Licensed under the Apache License, Version 2.0.
// Slate dock tab: an API key field, a prompt field, a tier dropdown, and a
// Generate button that runs a real text-to-3D generation and drops the
// imported mesh into the active editor level. The key is kept in the
// per-project editor ini on this machine (Saved/Config, not source control).
#pragma once

#include "CoreMinimal.h"
#include "ThreeWsClient.h"
#include "Widgets/SCompoundWidget.h"

class SEditableTextBox;
class STextBlock;

class SThreeWsForgeWindow : public SCompoundWidget
{
public:
	SLATE_BEGIN_ARGS(SThreeWsForgeWindow) {}
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs);

private:
	TSharedPtr<FThreeWsClient> Client;
	TSharedPtr<SEditableTextBox> ApiKeyBox;
	TSharedPtr<SEditableTextBox> PromptBox;
	TSharedPtr<STextBlock> StatusText;
	TArray<FString> Tiers;
	// Owned by the widget: SComboBox keeps a pointer to its options source.
	TArray<TSharedPtr<FString>> TierOptions;
	int32 SelectedTierIndex = 0;
	bool bBusy = false;

	FReply OnGenerateClicked();
	void SetStatus(const FString& Message);
	void RunGeneration(FString Prompt, FString Tier);
	void OnGlbReady(const FString& GlbPath);
};
