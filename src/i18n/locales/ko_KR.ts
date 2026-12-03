import type { LanguageMetadata, LanguageTranslation } from '../types';

export const ko_KR: LanguageTranslation = {
    translation: {
        ai_domain_layout: {
            studio: {
                settings: 'AI 설정 및 작업 세션',
                map: '업무 지도',
                current: '현재 ERD · 아직 변경하지 않았습니다',
                candidate: '배치 제안 · 아직 적용하지 않았습니다',
                coverage: '테이블 {{count}} / {{total}} · 관계 {{links}}',
                assignments: '도메인 및 테이블 분류 · {{count}}개',
                adjust: '이 미리보기에서 수정',
                adjust_placeholder:
                    '다르게 나누고 싶은 업무 경계나 묶음을 설명해 주세요…',
                session_note:
                    '오른쪽 미리보기와 방금 보정한 내용을 이어서 수정합니다. 창이 열려 있는 동안 계속 조정할 수 있고 닫으면 대화가 초기화됩니다. 적용하기 전에는 저장된 ERD가 바뀌지 않습니다.',
                continue: '조정 요청',
            },
            execution: {
                title: '실행 대화',
                you: '나',
                initial_request: '테이블을 업무 도메인별로 배치합니다.',
                raw: '프롬프트·결과 데이터',
                result: '분류 결과 JSON',
                process: 'CLI 실행',
                tool_running: '실행 중',
                tool_completed: '완료',
                tool_requested: '도구 요청',
                tool_failed: '실패',
                waiting: '모델의 응답을 기다리고 있습니다…',
                truncated: '화면에 표시하는 출력 길이 제한에 도달했습니다.',
                prompt: '보낸 프롬프트',
                turn: '실행 {{count}}',
                session_help:
                    '최근 16회 실행 기록을 보관하며, 창이 열린 동안 작업 맥락을 유지하고, 후속 조정에 이전 검증 결과를 함께 보냅니다. CLI는 호출마다 새 프로세스로 실행됩니다. 공개 출력만 표시하며 내부 추론과 자격 증명은 제외합니다. 일부 CLI는 완료 시점에만 출력을 제공합니다.',
                stages: {
                    preflight: '연결 확인 중',
                    context: '비즈니스 맥락 검사 중',
                    classification: '업무 도메인 분류 중',
                    validation: '전체 테이블 분류 검증 중',
                    layout: '업무 중심 및 상세 배치 중',
                    routing: 'FK 연결 경로 계산 중',
                    ready: '미리보기 준비 완료',
                    error: '실행 실패',
                    cancelled: '취소됨',
                },
            },

            placing: '테이블과 FK 선 경로를 계산하는 중…',
            erd_preview: '배치 미리보기',
            preview_zoom_in: '미리보기 확대',
            preview_zoom_out: '미리보기 축소',
            preview_fit: '전체 ERD 보기',
            preview_help:
                '드래그로 이동 · 스크롤로 확대/축소 · 방향키, +/−, 0(전체). 적용 전 미리보기이며 현재 ERD는 바뀌지 않습니다.',

            connection_status: {
                disabled: '이 환경에서는 CLI 탐색이 꺼져 있습니다',
                ready: '연결됨',
                detected: '설치됨 · 로그인은 실행 시 확인',
                not_configured: 'API 키 필요',
                not_installed: 'CLI 설치 필요',
                auth_required: '로그인 또는 유효한 키 필요',
                account_restricted:
                    '이 계정은 사용 불가 · Antigravity에서 다른 계정으로 로그인하세요',
                unsupported:
                    '현재 CLI 버전은 필요한 실행 옵션을 지원하지 않습니다',
                error: '연결 확인 실패 · 새로고침해 주세요',
            },
            save_key: '키 저장',
            remove_saved_key: '저장한 키 지우기',
            key_save_failed:
                '키를 저장하지 못했습니다. 로컬 서버 연결을 확인해 주세요.',
            local_key_help:
                '이 컴퓨터에만 저장하며 다이어그램·내보내기에는 포함하지 않습니다. 저장한 키를 지우면 기존 환경변수 설정을 사용합니다.',
            key_placeholder: 'API 키를 입력하세요',
            api_key: 'API 키',
            set_key: '키 설정',
            cli_aliases: 'CLI 별칭 · 사용 권한은 실행 시 확인',
            cli_default: 'CLI 기본 모델',
            refresh_connections: '새로고침',
            discovery_help:
                '설치된 CLI와 API 모델 목록을 확인합니다. AI 생성 요청은 보내지 않습니다.',
            google_login_help:
                'Google 계정으로 연결하려면 Antigravity CLI를 사용하세요.',
            layout_options: '배치 옵션',
            connections: '연결 관리',
            choose_available_model:
                '선택한 모델이나 연결을 사용할 수 없습니다. 다른 모델을 고르거나 다시 연결해 주세요.',
            unavailable_selection: '사용 불가 · {{model}}',
            choose_model: '연결과 모델을 선택하세요',
            connection_auto: '권장 · {{model}}',
            context_model: '맥락 검사 모델',
            context_summary:
                '맥락 검사: {{model}} · 맥락을 입력한 경우에만 사용',
            title: '도메인별 정리',
            description:
                '전체 {{count}}개 테이블을 비즈니스 의미로 묶고, 도메인별 색상과 간격을 적용합니다.',
            disclosure:
                '선택한 AI 연결로 테이블·컬럼 이름, 주석, 관계 정보를 전송합니다. 실제 행 데이터는 보내지 않습니다. 해당 API 요금 또는 CLI 계정의 사용 한도가 적용됩니다.',
            include_comments: '테이블·컬럼 주석 포함',
            limits: '숨긴 테이블을 포함한 전체 다이어그램이 테이블 1,000개와 메타데이터 2MiB 제한을 모두 충족해야 합니다. 필요하면 주석을 제외하거나 다이어그램을 줄이세요.',
            model: '사용 모델: {{model}}',
            model_choice: '사용할 AI',
            connection_choice: '연결 방식',
            model_label: '모델',
            choose_connection: '연결을 선택하세요',
            connection_recommended: '권장 자동',
            stored_domains: '저장된 도메인',
            incremental_model: '신규 테이블 분류 모델',
            auto_arrange: '스키마·신규 테이블 자동 배치',
            auto_arrange_help:
                '연결된 CLI로 적용이나 설정 저장 없이 기본 배치합니다. 처음 불러온 스키마는 업무별로 정리하고 수동 배치의 위치·색상은 보존하며 신규 테이블만 관련 주제 옆에 놓습니다. 이 스위치는 즉시 저장됩니다. 연결 계정의 사용 한도가 적용됩니다.',
            save_preferences: '설정 저장',
            preferences_saved:
                '이 저장소의 설정을 저장했습니다. 기존 위치는 변경하지 않았습니다.',
            incremental_running: '신규 테이블 배치 중… 누르면 취소하고 확인',
            incremental_applied: '신규 {{count}}개 배치 완료',
            draft_pending:
                '새 테이블의 이름이나 구조를 정하면 자동 배치를 이어갑니다.',
            incremental_failed: '자동 배치 확인 필요',
            incremental_retry: '자동 배치 다시 시도',
            retry_saving: '저장 다시 시도',
            incremental_review:
                '신규 분류 {{count}}개는 확인이 필요합니다. 이유를 확인하거나 다시 분류해 수정하세요.',
            checking: 'AI 연결 설정 확인 중…',
            key_required:
                '아래에서 API 키를 추가하거나 지원하는 CLI에 로그인한 뒤 새로고침해 주세요.',
            guidance: '요구사항 (선택)',
            guidance_ignored:
                '맥락이 무관하거나 관련성이 불확실해 제외하고 스키마 정보만으로 분류했습니다.',
            guidance_placeholder:
                '예: 유저의 고교 학력은 고등학교 쪽, 대학 전공은 대학 쪽에 묶고 공통 분류·코드 테이블은 회색으로 표시해줘.',
            preserve_areas: '기존 Area 안의 테이블 위치 유지',
            area_kept:
                '기존 Area 안의 테이블은 위치를 유지하고 도메인 색상을 적용합니다. 나머지 테이블은 그 옆에 도메인별로 배치합니다.',
            area_detached:
                '모든 테이블을 기존 Area 소속에서 해제하고 재배치합니다. 기존 Area와 메모는 남겨둡니다.',
            generating: '비즈니스 도메인 분류 중… 몇 분 정도 걸릴 수 있습니다.',
            preview: '{{count}}개 도메인 분류 결과를 확인하세요',
            taxonomy_help:
                '분류·참조 테이블은 관련 도메인 안에서 회색으로 표시합니다. 적용 전에 소속과 분류 여부를 수정할 수 있습니다.',
            taxonomy: '분류·참조 테이블 (회색)',
            low_confidence: '확인 필요',
            domain_for: '{{name}} 소속 도메인',
            search: '테이블 검색',
            cancel: '취소',
            generate: '도메인 분류',
            regenerate: '다시 분류',
            restart: '현재 ERD로 다시 시작',
            retry_placement: '배치 계산 다시 시도',
            apply: '색상·배치 적용',
            saving: '저장 중…',
            errors: {
                AI_LAYOUT_PLACEMENT_FAILED:
                    '전체 배치를 계산하지 못했습니다. 다시 시도해 주세요. 현재 ERD는 변경되지 않았습니다.',
                AI_LAYOUT_UPSTREAM_ERROR:
                    'AI 제공자가 요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.',
                AI_LAYOUT_CLI_FAILED:
                    'CLI 실행에 실패했습니다. 해당 CLI에 로그인하고 다시 시도해 주세요.',
                AI_LAYOUT_CLI_UNSUPPORTED:
                    '현재 CLI 버전은 필요한 실행 옵션을 지원하지 않습니다. CLI를 업데이트하거나 다른 연결을 선택해 주세요.',
                AI_LAYOUT_CANCELLED:
                    '자동 분류를 취소했습니다. 배치를 확인하거나 자동 배치 다시 시도하세요. 저장이 이미 시작됐다면 Undo로 이전 위치를 복원할 수 있습니다.',
                AI_LAYOUT_CONTEXT_CHECK_FAILED:
                    '비즈니스 맥락을 검사하지 못했습니다. 다시 시도하거나 맥락을 비워 주세요.',
                AI_LAYOUT_CONFIG_ERROR:
                    'AI 설정을 읽지 못했습니다. 로컬 KeepERD 서버와 환경 설정을 확인하세요.',
                AI_LAYOUT_KEY_REQUIRED:
                    '사용할 API 키 또는 CLI 연결을 설정해 주세요.',
                AI_LAYOUT_RATE_LIMITED:
                    '선택한 연결의 요청 또는 사용 한도를 초과했습니다. 계정 한도를 확인하고 나중에 다시 시도해 주세요.',
                AI_LAYOUT_ACCESS_DENIED:
                    '선택한 연결에 다시 로그인하거나 API 키와 사용 권한을 확인해 주세요.',
                AI_LAYOUT_ACCOUNT_RESTRICTED:
                    '이 계정으로는 해당 AI 연결을 사용할 수 없습니다. Antigravity에서 사용 가능한 다른 계정으로 로그인한 뒤 연결을 새로고침해 주세요.',
                AI_LAYOUT_MODEL_UNAVAILABLE:
                    '이 연결에서 사용할 수 있는 모델을 다시 선택해 주세요.',
                AI_LAYOUT_BUSY:
                    '이미 AI 배치 요청이 진행 중입니다. 완료 후 다시 시도하세요.',
                AI_LAYOUT_TOO_LARGE:
                    '테이블 1,000개 또는 메타데이터 2MiB를 초과했습니다. 주석 포함을 끄거나 더 작은 다이어그램으로 시도하세요.',
                AI_LAYOUT_INVALID_INPUT:
                    '스키마 정보가 올바르지 않거나 지원 범위(테이블 1,000개)를 초과했습니다.',
                AI_LAYOUT_CONTEXT_TOO_LARGE:
                    '선택적 주석을 제외해도 스키마·미리보기·대화가 AI 입력 예산을 초과합니다. 요청을 줄이거나 현재 미리보기를 적용한 뒤 새 대화를 시작하거나 더 작은 다이어그램을 사용하세요. 테이블 누락이나 AI 호출은 없습니다.',
                AI_LAYOUT_CONTEXT_CHECK_TOO_LARGE:
                    '스키마와 비즈니스 맥락이 맥락 검사 예산을 초과합니다. 선택 입력인 비즈니스 맥락을 비우거나 더 작은 다이어그램으로 시도해 주세요. AI 호출은 없습니다.',
                AI_LAYOUT_INCOMPLETE:
                    '분류 응답이 끝까지 생성되지 않았습니다. 더 작은 다이어그램으로 시도하세요.',
                AI_LAYOUT_REFUSED: '모델이 이 스키마의 분류를 거절했습니다.',
                AI_LAYOUT_INVALID_RESULT:
                    '분류 결과가 누락되었거나 올바르지 않습니다. 다시 분류하세요.',
                AI_LAYOUT_UNAVAILABLE:
                    'AI 연결에 실패했거나 시간이 초과되었습니다. 잠시 후 다시 시도하세요.',
                AI_LAYOUT_STALE:
                    '분류를 시작한 뒤 다이어그램이 변경됐습니다. “현재 ERD로 다시 시작”을 눌러 현재 내용으로 분류하세요.',
                AI_LAYOUT_SAVE_FAILED:
                    '배치를 저장하지 못했습니다. 작업공간 연결을 확인하세요.',
                AI_LAYOUT_FAILED:
                    '도메인 분류에 실패했습니다. 서버 설정을 확인하고 다시 시도하세요.',
            },
        },
        editor_sidebar: {
            new_diagram: '새로 만들기',
            browse: '열기',
            tables: '테이블',
            refs: 'Refs',
            dependencies: '종속성',
            custom_types: '사용자 지정 타입',
            visuals: '시각화',
        },
        menu: {
            actions: {
                actions: '작업',
                new: '새로 만들기...',
                browse: '모든 데이터베이스...',
                save: '저장',
                import: '데이터베이스 가져오기',
                export_sql: 'SQL로 저장',
                export_as: '다른 형식으로 저장',
                delete_diagram: '삭제',
            },
            edit: {
                edit: '편집',
                undo: '실행 취소',
                redo: '다시 실행',
                clear: '모두 지우기',
            },
            view: {
                view: '보기',
                show_sidebar: '사이드바 보이기',
                hide_sidebar: '사이드바 숨기기',
                hide_cardinality: '카디널리티 숨기기',
                show_cardinality: '카디널리티 보이기',
                hide_field_attributes: '필드 속성 숨기기',
                show_field_attributes: '필드 속성 보이기',
                zoom_on_scroll: '스크롤 시 확대',
                show_views: '데이터베이스 뷰',
                theme: '테마',
                show_dependencies: '종속성 보이기',
                hide_dependencies: '종속성 숨기기',
                // TODO: Translate
                show_minimap: 'Show Mini Map',
                hide_minimap: 'Hide Mini Map',
            },
            backup: {
                backup: '백업',
                export_diagram: '다이어그램 내보내기',
                restore_diagram: '다이어그램 복구',
            },
            help: {
                help: '도움말',
                docs_website: '선적 서류 비치',
                join_discord: 'Discord 가입',
            },
        },

        delete_diagram_alert: {
            title: '다이어그램 삭제',
            description:
                '이 작업은 되돌릴 수 없으며 다이어그램이 영구적으로 삭제됩니다.',
            cancel: '취소',
            delete: '삭제',
        },

        clear_diagram_alert: {
            title: '다이어그램 지우기',
            description:
                '이 작업은 되돌릴 수 없으며 다이어그램의 모든 데이터가 지워집니다.',
            cancel: '취소',
            clear: '지우기',
        },

        reorder_diagram_alert: {
            title: '다이어그램 자동 정렬',
            description:
                '이 작업은 모든 다이어그램이 재정렬됩니다. 계속하시겠습니까?',
            reorder: '자동 정렬',
            cancel: '취소',
        },

        copy_to_clipboard_toast: {
            unsupported: {
                title: '복사 실패',
                description: '클립보드가 지원되지 않습니다"',
            },
            failed: {
                title: '복사 실패',
                description: '문제가 발생했습니다. 다시 시도해주세요.',
            },
        },

        theme: {
            system: '시스템 설정에 따름',
            light: '밝게',
            dark: '어둡게',
        },

        zoom: {
            on: '활성화',
            off: '비활성화',
        },

        last_saved: '최근 저장일시: ',
        saved: '저장됨',
        loading_diagram: '다이어그램 로딩중...',
        deselect_all: '모두 선택 해제',
        select_all: '모두 선택',
        clear: '지우기',
        show_more: '더 보기',
        show_less: '간략히',
        copy_to_clipboard: '클립보드에 복사',
        copied: '복사됨!',

        side_panel: {
            view_all_options: '전체 옵션 보기...',
            tables_section: {
                tables: '테이블',
                add_table: '테이블 추가',
                add_view: '뷰 추가',
                filter: '필터',
                collapse: '모두 접기',
                // TODO: Translate
                clear: 'Clear Filter',
                no_results: 'No tables found matching your filter.',
                // TODO: Translate
                show_list: 'Show Table List',
                show_dbml: 'Show DBML Editor',
                all_hidden: '모든 테이블이 숨겨져 있습니다',
                show_all: '모두 표시',

                table: {
                    fields: '필드',
                    nullable: 'null 여부',
                    primary_key: '기본키',
                    indexes: '인덱스',
                    check_constraints: '체크 제약조건',
                    comments: '주석',
                    no_comments: '주석 없음',
                    add_field: '필드 추가',
                    add_index: '인덱스 추가',
                    add_check: '체크 추가',
                    index_select_fields: '필드 선택',
                    no_types_found: '타입을 찾을 수 없습니다.',
                    field_name: '이름',
                    field_type: '타입',
                    field_actions: {
                        title: '필드 속성',
                        unique: '유니크 여부',
                        auto_increment: '자동 증가',
                        comments: '주석',
                        no_comments: '주석 없음',
                        delete_field: '필드 삭제',
                        // TODO: Translate
                        default_value: 'Default Value',
                        no_default: 'No default',
                        // TODO: Translate
                        character_length: 'Max Length',
                        precision: '정밀도',
                        scale: '소수점 자릿수',
                    },
                    index_actions: {
                        title: '인덱스 속성',
                        name: '인덱스 명',
                        unique: '유니크 여부',
                        index_type: '인덱스 타입',
                        delete_index: '인덱스 삭제',
                    },
                    check_constraint_actions: {
                        title: '체크 제약조건',
                        expression: '표현식',
                        delete: '체크 제약조건 삭제',
                    },
                    table_actions: {
                        title: '테이블 작업',
                        change_schema: '스키마 변경',
                        add_field: '필드 추가',
                        add_index: '인덱스 추가',
                        duplicate_table: '테이블 복제',
                        delete_table: '테이블 삭제',
                    },
                },
                empty_state: {
                    title: '테이블 없음',
                    description: '테이블을 만들어 시작하세요.',
                },
            },
            refs_section: {
                refs: 'Refs',
                filter: '필터',
                collapse: '모두 접기',
                add_relationship: '연관 관계 추가',
                relationships: '연관 관계',
                dependencies: '종속성',
                relationship: {
                    relationship: '연관 관계',
                    primary: '주 테이블',
                    foreign: '관련 테이블',
                    cardinality: '카디널리티',
                    delete_relationship: '제거',
                    switch_tables: '테이블 전환',
                    relationship_actions: {
                        title: '연관 관계 작업',
                        delete_relationship: '연관 관계 삭제',
                    },
                },
                dependency: {
                    dependency: '종속성',
                    table: '테이블',
                    dependent_table: '뷰 테이블',
                    delete_dependency: '삭제',
                    dependency_actions: {
                        title: '종속성 작업',
                        delete_dependency: '뷰 테이블 삭제',
                    },
                },
                empty_state: {
                    title: '연관 관계 없음',
                    description: '연관 관계를 만들어 시작하세요.',
                },
            },

            areas_section: {
                areas: '영역',
                add_area: '영역 추가',
                filter: '필터',
                clear: '필터 지우기',
                no_results: '필터와 일치하는 영역을 찾을 수 없습니다.',

                area: {
                    area_actions: {
                        title: '영역 작업',
                        edit_name: '이름 편집',
                        delete_area: '영역 삭제',
                    },
                },
                empty_state: {
                    title: '영역 없음',
                    description: '영역을 만들어 시작하세요',
                },
            },

            visuals_section: {
                visuals: '시각화',
                tabs: {
                    areas: '영역',
                    notes: '메모',
                },
            },

            notes_section: {
                filter: '필터',
                add_note: '메모 추가',
                no_results: '메모를 찾을 수 없습니다',
                clear: '필터 지우기',
                empty_state: {
                    title: '메모 없음',
                    description:
                        '캔버스에 텍스트 주석을 추가하려면 메모를 만드세요',
                },
                note: {
                    empty_note: '빈 메모',
                    note_actions: {
                        title: '메모 작업',
                        edit_content: '내용 편집',
                        delete_note: '메모 삭제',
                    },
                },
            },

            custom_types_section: {
                custom_types: '사용자 정의 타입',
                filter: '필터',
                clear: '필터 지우기',
                no_results:
                    '필터와 일치하는 사용자 정의 타입을 찾을 수 없습니다.',
                new_type: '새 타입',
                empty_state: {
                    title: '사용자 정의 타입 없음',
                    description:
                        '데이터베이스에서 사용 가능한 사용자 정의 타입이 여기에 표시됩니다',
                },
                custom_type: {
                    kind: '종류',
                    enum_values: '열거형 값',
                    composite_fields: '필드',
                    no_fields: '정의된 필드 없음',
                    no_values: '정의된 열거형 값이 없습니다',
                    field_name_placeholder: '필드 이름',
                    field_type_placeholder: '타입 선택',
                    add_field: '필드 추가',
                    no_fields_tooltip:
                        '이 사용자 정의 타입에 정의된 필드가 없습니다',
                    custom_type_actions: {
                        title: '작업',
                        highlight_fields: '필드 강조 표시',
                        delete_custom_type: '삭제',
                        clear_field_highlight: '강조 표시 지우기',
                    },
                    delete_custom_type: '타입 삭제',
                },
            },
        },

        toolbar: {
            zoom_in: '확대',
            zoom_out: '축소',
            save: '저장',
            show_all: '전체 저장',
            undo: '실행 취소',
            redo: '다시 실행',
            reorder_diagram: '다이어그램 자동 정렬',
            // TODO: Translate
            clear_custom_type_highlight: 'Clear highlight for "{{typeName}}"',
            custom_type_highlight_tooltip:
                'Highlighting "{{typeName}}" - Click to clear',
            highlight_overlapping_tables: '겹치는 테이블 강조 표시',
            filter: '테이블 필터',
        },

        new_diagram_dialog: {
            database_selection: {
                title: '당신의 데이터베이스 종류가 무엇인가요?',
                description:
                    '각 데이터베이스에는 고유한 기능과 특징이 있습니다.',
                check_examples_long: '예제 확인',
                check_examples_short: '예제들',
            },

            import_database: {
                title: '당신의 데이터베이스를 가져오세요',
                database_edition: '데이터베이스 세부 종류:',
                step_1: '데이터베이스에서 아래의 SQL을 실행해주세요:',
                step_2: '이곳에 결과를 붙여넣어주세요 →',
                script_results_placeholder: '이곳에 스크립트 결과를 입력...',
                ssms_instructions: {
                    button_text: 'SSMS을 사용하시는 경우',
                    title: '지침',
                    step_1: '도구 > 옵션 > 쿼리 응답 > SQL Server',
                    step_2: '"결과를 그리드로 표시"를 사용하는 경우 비 XML 데이터에 대해 검색되는 최대 문자 수를 변경합니다. (9999999로 설정)',
                },
                instructions_link: '도움이 필요하신가요? 영상 가이드 보기',
                check_script_result: '스크립트 결과 확인',
            },

            cancel: '취소',
            back: '뒤로가기',
            import_from_file: '파일에서 가져오기',
            empty_diagram: '빈 데이터베이스',
            continue: '계속',
            import: '가져오기',
        },

        open_diagram_dialog: {
            title: '데이터베이스 열기',
            description: '아래의 목록에서 다이어그램을 선택하세요.',
            table_columns: {
                name: '이름',
                created_at: '생성일시',
                last_modified: '최근 수정일시',
                tables_count: '테이블 갯수',
            },
            cancel: '취소',
            open: '열기',
            new_database: '새 데이터베이스',

            diagram_actions: {
                open: '열기',
                duplicate: '복제',
                delete: '삭제',
            },
        },

        export_sql_dialog: {
            title: 'SQL로 내보내기',
            description: '다이어그램 스키마를 {{databaseType}} SQL로 내보내기',
            close: '닫기',
            loading: {
                text: '{{databaseType}} SQL을 AI가 생성하고 있습니다...',
                description: '30초 정도 걸릴 수 있습니다.',
            },
            error: {
                message:
                    'SQL 생성에 실패하였습니다. 잠시후 다시 시도해주세요 계속해서 증상이 발생하는 경우 <0>우리에게 연락해주세요</0>.',
                description:
                    '당신의 OPENAI_TOKEN가 있는 경우, <0>여기에서</0> 메뉴얼을 참고하여 사용하실 수 있습니다.',
            },
        },

        create_relationship_dialog: {
            title: '연관 관계 생성',
            primary_table: '주 테이블',
            primary_field: '주 필드',
            referenced_table: '참조 테이블',
            referenced_field: '참조 필드',
            primary_table_placeholder: '테이블 선택',
            primary_field_placeholder: '필드 선택',
            referenced_table_placeholder: '테이블 선택',
            referenced_field_placeholder: '필드 선택',
            no_tables_found: '테이블을 찾을 수 없습니다',
            no_fields_found: '필드를 찾을 수 없습니다',
            create: '생성',
            cancel: '취소',
        },

        import_database_dialog: {
            title: '현재 다이어그램 가져오기',
            override_alert: {
                title: '데이터베이스 가져오기',
                content: {
                    alert: '이 다이어그램을 가져오면 기존 테이블 및 연관 관계에 영향을 미칩니다.',
                    new_tables:
                        '<bold>{{newTablesNumber}}</bold>개의 신규 테이블 생성됨',
                    new_relationships:
                        '<bold>{{newRelationshipsNumber}}</bold>개의 신규 연관 관계 생성됨',
                    tables_override:
                        '<bold>{{tablesOverrideNumber}}</bold>개의 테이블이 덮어씌워짐',
                    proceed: '정말로 가져오시겠습니까?',
                },
                import: '가져오기',
                cancel: '취소',
            },
        },

        export_image_dialog: {
            title: '이미지로 내보내기',
            description: '내보낼 배율을 선택해주세요:',
            scale_1x: '1x (저화질)',
            scale_2x: '2x (일반 화질)',
            scale_4x: '4x (최고 화질)',
            cancel: '취소',
            export: '내보내기',
            // TODO: Translate
            advanced_options: 'Advanced Options',
            pattern: 'Include background pattern',
            pattern_description: 'Add subtle grid pattern to background.',
            transparent: 'Transparent background',
            transparent_description: 'Remove background color from image.',
        },

        new_table_schema_dialog: {
            title: '스키마 선택',
            description:
                '현재 여러 스키마가 표시됩니다. 새 테이블을 위해 하나를 선택합니다.',
            cancel: '취소',
            confirm: 'Confirm',
        },

        update_table_schema_dialog: {
            title: '스키마 변경',
            description: '"{{tableName}}" 테이블 스키마를 수정합니다',
            cancel: '취소',
            confirm: '변경',
        },

        create_table_schema_dialog: {
            title: '새 스키마 생성',
            description:
                '아직 스키마가 없습니다. 테이블을 정리하기 위해 첫 번째 스키마를 생성하세요.',
            create: '생성',
            cancel: '취소',
        },

        star_us_dialog: {
            title: '개선할 수 있도록 도와주세요!',
            description:
                'GitHub에 별을 찍어주시겠습니까? 클릭 한번이면 됩니다!',
            close: '아직은 괜찮아요',
            confirm: '당연하죠!',
        },
        export_diagram_dialog: {
            title: '다이어그램 내보내기',
            description: '내보낼 형식을 선택해주세요:',
            format_json: 'JSON',
            cancel: '취소',
            export: '내보내기',
            error: {
                title: '다이어그램 내보내기 오류',
                description:
                    '무언가 문제가 발생하였습니다. 도움이 필요하신 경우 https://github.com/craftdio/keeperd/issues으로 연락해주세요.',
            },
        },
        import_diagram_dialog: {
            title: '다이어그램 가져오기',
            description: '아래에 다이어그램 JSON을 첨부해주세요:',
            cancel: '취소',
            import: '가져오기',
            error: {
                title: '다이어그램 가져오기 오류',
                description:
                    '다이어그램 JSON이 유효하지 않습니다. JSON이 올바른 형식인지 확인해주세요. 도움이 필요하신 경우 https://github.com/craftdio/keeperd/issues으로 연락해주세요.',
            },
        },
        // TODO: Translate
        import_dbml_dialog: {
            example_title: 'Import Example DBML',
            title: 'Import DBML',
            description: 'Import a database schema from DBML format.',
            import: 'Import',
            cancel: 'Cancel',
            skip_and_empty: 'Skip & Empty',
            show_example: 'Show Example',
            error: {
                title: 'Error',
                description: 'Failed to parse DBML. Please check the syntax.',
            },
        },
        relationship_type: {
            one_to_one: '일대일 (1:1)',
            one_to_many: '일대다 (1:N)',
            many_to_one: '다대일 (N:1)',
            many_to_many: '다대다 (N:N)',
        },

        canvas_context_menu: {
            new_table: '새 테이블',
            new_view: '새 뷰',
            new_relationship: '새 연관관계',
            new_area: '새 영역',
            new_note: '새 메모',
        },

        table_node_context_menu: {
            edit_table: '테이블 수정',
            duplicate_table: '테이블 복제',
            delete_table: '테이블 삭제',
            add_relationship: 'Add Relationship', // TODO: Translate
            move_to_area: '영역으로 이동',
            no_area: '영역 없음',
        },

        color_picker: {
            choose_color: '색상 선택',
            hex_color: 'HEX 색상',
            invalid_hex: '6자리 HEX 색상을 입력하세요 (RRGGBB).',
            apply: '적용',
            cancel: '취소',
            mixed: '혼합 색상',
            current: '현재',
            preview: '미리보기',
            presets: '기본 색상',
            hue: '색조',
            saturation_brightness: '채도와 밝기',
            saturation: '채도',
            brightness: '밝기',
        },

        selected_table_colors: {
            count: '선택한 테이블 {{count}}개',
            mixed: '혼합 색상',
        },

        canvas: {
            all_tables_hidden: '모든 테이블이 숨겨져 있습니다',
            show_all_tables: '모두 표시',
        },

        canvas_filter: {
            title: '테이블 필터',
            search_placeholder: '테이블 검색...',
            group_by_schema: '스키마별 그룹화',
            group_by_area: '영역별 그룹화',
            no_tables_found: '테이블을 찾을 수 없습니다',
            empty_diagram_description: '시작하려면 테이블을 만드세요',
            no_tables_description: '검색 또는 필터를 조정해 보세요',
            clear_filter: '필터 지우기',
        },

        snap_to_grid_tooltip: '그리드에 맞추기 ({{key}}를 누른채 유지)',

        tool_tips: {
            double_click_to_edit: '더블클릭하여 편집',
        },

        language_select: {
            change_language: '언어',
        },

        on: '켜기',
        off: '끄기',
    },
};

export const ko_KRMetadata: LanguageMetadata = {
    name: 'Korean',
    nativeName: '한국어',
    code: 'ko_KR',
};
